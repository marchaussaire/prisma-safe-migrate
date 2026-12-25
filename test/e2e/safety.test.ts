import { join } from "node:path";
import { describe, expect, inject, it, onTestFinished } from "vitest";
import { PrismaProject } from "./helpers/project.ts";
import type { PrismaMajor, Provider } from "../../src/types.ts";
import type { CliJson, CliRun, DatabaseServers, MatrixEntry } from "./helpers/types.ts";

const SERVER_MATRIX: MatrixEntry[] = [6, 7].flatMap((prisma) =>
  (["postgresql", "mysql"] as const).map((provider) => ({ prisma: prisma as PrismaMajor, provider })),
);

const MODELS: string = `enum Role {
  USER
  ADMIN
  GUEST
}

model User {
  id    Int    @id @default(autoincrement())
  email String @unique
  age   Int
  role  Role   @default(USER)
}`;

async function withProject(
  prisma: PrismaMajor,
  provider: Provider,
  models: string,
  test: (project: PrismaProject) => Promise<void>,
): Promise<void> {
  const servers: DatabaseServers = inject("databaseServers");
  const project: PrismaProject = await PrismaProject.create({ prisma, provider, models }, servers);
  onTestFinished(() => {
    project.remove();
  });
  await test(project);
}

describe.each(SERVER_MATRIX)("Prisma $prisma, $provider", ({ prisma, provider }) => {
  it("refuses a database that is not local, before running Prisma", async () => {
    await withProject(prisma, provider, MODELS, async (project) => {
      project.writeConnection({
        main: "postgresql://u:secret@db.example.com:5432/app",
        shadow: project.databases.shadow,
      });
      const refused: CliRun = await project.cli(["apply"]);
      expect(refused.exitCode, refused.stderr).toBe(5);
      expect(refused.stderr).toContain("--allow-host db.example.com");
      expect(refused.stderr).not.toContain("secret");
    });
  });

  it("refuses a shadow database that is the main database", async () => {
    await withProject(prisma, provider, MODELS, async (project) => {
      project.writeConnection({ main: project.databases.main, shadow: project.databases.main });
      const refused: CliJson = await project.cliJson(["create", "init"]);
      expect(refused.status).toBe("refused");
      expect(refused.exitCode).toBe(5);
      expect(project.migrationFolders()).toEqual([]);
    });
  });

  it("blocks a removed enum value and a type change", async () => {
    await withProject(prisma, provider, MODELS, async (project) => {
      expect((await project.cliJson(["create", "init", "--apply"])).status).toBe("created");
      project.writeModels(MODELS.replace("  GUEST\n", "").replace("age   Int", "age   String"));
      const blocked: CliJson = await project.cliJson(["create", "shrink"]);
      expect(blocked.status).toBe("blocked");
      expect(
        blocked.findings
          .filter((finding) => finding.severity === "data-loss")
          .map((finding) => finding.rule)
          .sort(),
      ).toEqual(["alter-column-type", "drop-enum-value"]);
    });
  });

  it("reviews existing migrations", async () => {
    await withProject(prisma, provider, MODELS, async (project) => {
      expect((await project.cliJson(["create", "init"])).status).toBe("created");
      project.writeModels(MODELS.replace("  age   Int\n", ""));
      expect((await project.cliJson(["create", "drop_age", "--allow", "drop-column:User.age"])).status).toBe("created");
      const [, dropAge] = project.migrationFolders();
      if (dropAge === undefined) {
        throw new Error("drop_age migration missing");
      }
      const file: string = join(project.migrationsDir, dropAge, "migration.sql");

      const blocked: CliRun = await project.cli(["review", file]);
      expect(blocked.exitCode, blocked.stdout + blocked.stderr).toBe(2);
      const reviewed: CliJson = await project.cliJson(["review", file, "--allow", "drop-column:User.age"]);
      expect(reviewed.status).toBe("reviewed");
    });
  });
});

describe("configuration errors", () => {
  it("explains that Prisma 7 needs a prisma.config.ts, never reports nothing to do", async () => {
    await withProject(7, "sqlite", "model A {\n  id Int @id\n}", async (project) => {
      project.removeConfig();
      const failed: CliJson = await project.cliJson(["create", "init"]);
      expect(failed.status).toBe("error");
      expect(failed.error?.message).toContain("prisma.config.ts");
    });
  });

  it("prints one valid JSON document on usage errors", async () => {
    await withProject(6, "sqlite", "model A {\n  id Int @id\n}", async (project) => {
      const run: CliRun = await project.cli(["create", "Bad Name", "--json"]);
      expect(run.exitCode).toBe(1);
      const failed: CliJson = JSON.parse(run.stdout) as CliJson;
      expect(failed.error?.message).toContain('Try "bad_name"');
    });
  });
});
