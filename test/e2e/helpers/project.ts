import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import mysql from "mysql2/promise";
import type { ExecException } from "node:child_process";
import type { CliJson, CliRun, DatabaseServers, Databases, ProjectSetup } from "./types.ts";

const REPO_ROOT: string = resolve(import.meta.dirname, "../../..");
const CLI_ENTRY: string = join(REPO_ROOT, "dist/cli/main.mjs");
const ISOLATED_ENV_KEYS: readonly string[] = ["DATABASE_URL", "SHADOW_DATABASE_URL", "NO_COLOR", "FORCE_COLOR"];

/** A throwaway Prisma project wired to the repository's Prisma 6 or 7, with its own databases. */
export class PrismaProject {
  readonly dir: string;
  readonly setup: ProjectSetup;
  readonly databases: Databases;

  private constructor(dir: string, setup: ProjectSetup, databases: Databases) {
    this.dir = dir;
    this.setup = setup;
    this.databases = databases;
  }

  static async create(setup: ProjectSetup, servers: DatabaseServers): Promise<PrismaProject> {
    const dir: string = mkdtempSync(join(tmpdir(), "psm-e2e-"));
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    mkdirSync(join(dir, "prisma"), { recursive: true });
    symlinkSync(join(REPO_ROOT, "node_modules", `prisma${setup.prisma}`), join(dir, "node_modules", "prisma"), "dir");
    writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name: "e2e-project", private: true })}\n`);
    const databases: Databases = await createDatabases(setup, servers, dir);
    const project: PrismaProject = new PrismaProject(dir, setup, databases);
    project.writeConnection();
    project.writeModels(setup.models);
    return project;
  }

  get migrationsDir(): string {
    return join(this.dir, "prisma", "migrations");
  }

  /** Rewrites the schema: datasource block (as each Prisma version wants it) followed by `models`. */
  writeModels(models: string): void {
    const sqlite: boolean = this.setup.provider === "sqlite";
    const datasource: string =
      this.setup.prisma === 7
        ? `datasource db {\n  provider = "${this.setup.provider}"\n}\n`
        : `datasource db {\n  provider = "${this.setup.provider}"\n  url      = env("DATABASE_URL")\n` +
          (sqlite ? "" : `  shadowDatabaseUrl = env("SHADOW_DATABASE_URL")\n`) +
          "}\n";
    writeFileSync(join(this.dir, "prisma", "schema.prisma"), `${datasource}\n${models}\n`);
  }

  /** Runs the built CLI in the project, like an agent would: no TTY, stdin closed. */
  cli(args: readonly string[]): Promise<CliRun> {
    const env: NodeJS.ProcessEnv = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !ISOLATED_ENV_KEYS.includes(key)),
    );
    return new Promise<CliRun>((done) => {
      const child = execFile(
        process.execPath,
        [CLI_ENTRY, ...args],
        { cwd: this.dir, env: { ...env, NO_COLOR: "1" }, encoding: "utf8" },
        (error: ExecException | null, stdout: string, stderr: string) => {
          done({ exitCode: error === null ? 0 : typeof error.code === "number" ? error.code : -1, stdout, stderr });
        },
      );
      child.stdin?.end();
    });
  }

  async cliJson(args: readonly string[]): Promise<CliJson> {
    const run: CliRun = await this.cli([...args, "--json"]);
    return JSON.parse(run.stdout) as CliJson;
  }

  migrationFolders(): string[] {
    if (!existsSync(this.migrationsDir)) {
      return [];
    }
    return readdirSync(this.migrationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  }

  /** Runs SQL on the main database and returns the rows. */
  async query(sql: string): Promise<Record<string, unknown>[]> {
    switch (this.setup.provider) {
      case "postgresql": {
        const client: pg.Client = new pg.Client({ connectionString: this.databases.main });
        await client.connect();
        const result: pg.QueryResult = await client.query(sql);
        await client.end();
        return result.rows as Record<string, unknown>[];
      }
      case "mysql": {
        const connection: mysql.Connection = await mysqlConnection(this.databases.main);
        const [rows] = await connection.query(sql);
        await connection.end();
        return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
      }
      case "sqlite": {
        const database: DatabaseSync = new DatabaseSync(this.databases.main.replace(/^file:/, ""));
        if (!sql.trim().toUpperCase().startsWith("SELECT")) {
          database.exec(sql);
          database.close();
          return [];
        }
        const rows: Record<string, unknown>[] = database.prepare(sql).all();
        database.close();
        return rows;
      }
    }
  }

  remove(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** Points the project at other databases (prisma.config.ts for Prisma 7, .env for Prisma 6). */
  writeConnection(databases: Databases = this.databases): void {
    if (this.setup.prisma === 7) {
      const shadow: string =
        this.setup.provider === "sqlite" ? "" : `, shadowDatabaseUrl: ${JSON.stringify(databases.shadow)}`;
      writeFileSync(
        join(this.dir, "prisma.config.ts"),
        "export default {\n" +
          '  schema: "prisma/schema.prisma",\n' +
          '  migrations: { path: "prisma/migrations" },\n' +
          `  datasource: { url: ${JSON.stringify(databases.main)}${shadow} },\n` +
          "};\n",
      );
      return;
    }
    const shadow: string = this.setup.provider === "sqlite" ? "" : `SHADOW_DATABASE_URL="${databases.shadow}"\n`;
    writeFileSync(join(this.dir, ".env"), `DATABASE_URL="${databases.main}"\n${shadow}`);
  }

  removeConfig(): void {
    rmSync(join(this.dir, "prisma.config.ts"));
  }
}

async function createDatabases(setup: ProjectSetup, servers: DatabaseServers, dir: string): Promise<Databases> {
  const suffix: string = randomUUID().replaceAll("-", "").slice(0, 12);
  const names: Databases = { main: `app_${suffix}`, shadow: `shadow_${suffix}` };
  switch (setup.provider) {
    case "sqlite":
      return { main: `file:${join(dir, "prisma", "dev.db")}`, shadow: "" };
    case "postgresql": {
      const client: pg.Client = new pg.Client({ connectionString: servers.postgresql });
      await client.connect();
      await client.query(`CREATE DATABASE "${names.main}"`);
      await client.query(`CREATE DATABASE "${names.shadow}"`);
      await client.end();
      return {
        main: withDatabase(servers.postgresql, names.main),
        shadow: withDatabase(servers.postgresql, names.shadow),
      };
    }
    case "mysql": {
      const connection: mysql.Connection = await mysqlConnection(servers.mysql);
      await connection.query(`CREATE DATABASE \`${names.main}\``);
      await connection.query(`CREATE DATABASE \`${names.shadow}\``);
      await connection.end();
      return { main: withDatabase(servers.mysql, names.main), shadow: withDatabase(servers.mysql, names.shadow) };
    }
  }
}

/** Test containers only: the local MySQL server's key may be fetched without TLS. */
function mysqlConnection(url: string): Promise<mysql.Connection> {
  return mysql.createConnection({ uri: url, allowPublicKeyRetrieval: true });
}

function withDatabase(serverUrl: string, database: string): string {
  const url: URL = new URL(serverUrl);
  url.pathname = `/${database}`;
  return url.toString();
}
