import { beforeEach, describe, expect, inject, it } from "vitest";
import { PrismaProject } from "./helpers/project.ts";
import type { PrismaMajor, Provider } from "../../src/types.ts";
import type { CliJson, CliRun } from "./helpers/types.ts";

interface MatrixEntry {
  prisma: PrismaMajor;
  provider: Provider;
}

const MATRIX: MatrixEntry[] = [6, 7].flatMap((prisma) =>
  (["postgresql", "mysql", "sqlite"] as const).map((provider) => ({ prisma: prisma as PrismaMajor, provider })),
);

const USER_MODEL: string = `model User {
  id    Int    @id @default(autoincrement())
  email String @unique
  name  String
}`;

const USER_WITHOUT_NAME: string = `model User {
  id    Int    @id @default(autoincrement())
  email String @unique
}`;

const USER_WITH_FULL_NAME: string = `model User {
  id       Int    @id @default(autoincrement())
  email    String @unique
  fullName String
}`;

describe.each(MATRIX)("Prisma $prisma, $provider", ({ prisma, provider }) => {
  let project: PrismaProject;

  beforeEach(async () => {
    project = await PrismaProject.create({ prisma, provider, models: USER_MODEL }, inject("databaseServers"));
    return (): void => {
      project.remove();
    };
  });

  async function initAndApply(): Promise<void> {
    const init: CliJson = await project.cliJson(["create", "init", "--apply"]);
    expect(init.status, JSON.stringify(init.error)).toBe("created");
    await project.query(`INSERT INTO ${quote(provider, "User")} (email, name) VALUES ('ada@example.com', 'Ada')`);
  }

  it("creates and applies the first migration, then reports nothing to do", async () => {
    const init: CliJson = await project.cliJson(["create", "init", "--apply"]);
    expect(init.status, JSON.stringify(init.error)).toBe("created");
    expect(init.applied).toBe(true);
    expect(project.migrationFolders()).toHaveLength(1);

    const again: CliJson = await project.cliJson(["create", "again"]);
    expect(again.status).toBe("nothing-to-do");
    expect(again.exitCode).toBe(0);
    expect(project.migrationFolders()).toHaveLength(1);

    const check: CliJson = await project.cliJson(["check"]);
    expect(check.status).toBe("in-sync");
  });

  it("blocks a dropped column until it is acknowledged", async () => {
    await initAndApply();
    project.writeModels(USER_WITHOUT_NAME);

    const check: CliRun = await project.cli(["check"]);
    expect(check.exitCode).toBe(4);

    const blocked: CliRun = await project.cli(["create", "drop_name", "--json"]);
    expect(blocked.exitCode).toBe(2);
    const result: CliJson = JSON.parse(blocked.stdout) as CliJson;
    expect(result.findings.map((finding) => `${finding.rule}:${finding.allowTarget}`)).toContain(
      "drop-column:User.name",
    );
    expect(project.migrationFolders()).toHaveLength(1);

    const allowed: CliJson = await project.cliJson([
      "create",
      "drop_name",
      "--allow",
      "drop-column:User.name",
      "--apply",
    ]);
    expect(allowed.status, JSON.stringify(allowed.error)).toBe("created");
    expect(project.migrationFolders()).toHaveLength(2);
  });

  it("turns a drop and an add into a rename that keeps the data", async () => {
    await initAndApply();
    project.writeModels(USER_WITH_FULL_NAME);

    const blocked: CliJson = await project.cliJson(["create", "full_name"]);
    expect(blocked.status).toBe("blocked");
    expect(blocked.findings.map((finding) => finding.rule)).toContain("rename-suspected");
    expect(blocked.next[0]).toContain("--rename User.name:fullName");

    const renamed: CliJson = await project.cliJson([
      "create",
      "full_name",
      "--rename",
      "User.name:fullName",
      "--apply",
    ]);
    expect(renamed.status, JSON.stringify(renamed.error)).toBe("created");
    const rows: Record<string, unknown>[] = await project.query(
      `SELECT ${quote(provider, "fullName")} AS v FROM ${quote(provider, "User")}`,
    );
    expect(rows.map((row) => row.v)).toEqual(["Ada"]);
  });

  it("reports drift without resetting anything", async () => {
    await initAndApply();
    await project.query(`ALTER TABLE ${quote(provider, "User")} ADD COLUMN extra INTEGER`);

    const drift: CliRun = await project.cli(["apply"]);
    expect(drift.exitCode, drift.stdout + drift.stderr).toBe(3);
    const rows: Record<string, unknown>[] = await project.query(`SELECT email FROM ${quote(provider, "User")}`);
    expect(rows).toHaveLength(1);
  });
});

function quote(provider: Provider, identifier: string): string {
  return provider === "mysql" ? `\`${identifier}\`` : `"${identifier}"`;
}
