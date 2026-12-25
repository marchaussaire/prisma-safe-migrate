import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { SafeMigrateError } from "../errors.ts";
import { findPackageJson, resolvePrismaInstallation } from "./installation.ts";
import { readDatasourceBlock } from "./schema-file.ts";
import type { DatasourceBlock, DatasourceValue } from "./schema-file.ts";
import type { PrismaInstallation, ProjectContext, ShadowDatabase } from "../types.ts";

export interface ProjectOptions {
  projectDir: string;
  /** `--schema`, resolved against `projectDir`. */
  schema: string | null;
  /** `--shadow-database-url` (Prisma 6 only). */
  shadowDatabaseUrl: string | null;
}

interface ConfigMigrations {
  path?: string;
}

interface ConfigDatasource {
  url?: string;
  shadowDatabaseUrl?: string;
}

/** The subset of a loaded Prisma config file this tool reads. */
interface LoadedPrismaConfig {
  loadedFromFile: string | null;
  schema?: string;
  migrations?: ConfigMigrations;
  datasource?: ConfigDatasource;
}

interface LoadConfigInput {
  configRoot: string;
}

interface ConfigLoadError {
  _tag: string;
  error?: Error;
}

interface ConfigFromFile {
  resolvedPath: string | null;
  config?: LoadedPrismaConfig;
  error?: ConfigLoadError;
}

interface PrismaConfigModule {
  loadConfigFromFile(input: LoadConfigInput): Promise<ConfigFromFile>;
}

interface PackageJsonWithMain {
  main: string;
}

interface PackageJsonPrismaField {
  schema?: string;
}

interface ProjectPackageJson {
  prisma?: PackageJsonPrismaField;
}

/** Schema locations Prisma itself looks at when nothing is configured, in Prisma's order. */
const PRISMA_DEFAULT_SCHEMA_PATHS: readonly string[] = ["prisma/schema.prisma", "schema.prisma", "prisma/schema"];
const MIGRATIONS_DIR_NAME: string = "migrations";
const ENV_FILE_NAME: string = ".env";
const CONFIG_NOT_FOUND: string = "ConfigFileNotFound";

/** Reads everything prisma-safe-migrate needs to know about the project, the way Prisma does. */
export async function loadProject(options: ProjectOptions): Promise<ProjectContext> {
  const projectDir: string = resolve(options.projectDir);
  const prisma: PrismaInstallation = resolvePrismaInstallation(projectDir);
  const config: LoadedPrismaConfig | null = await loadPrismaConfig(prisma, projectDir);
  if (prisma.major === 7 && config === null) {
    throw new SafeMigrateError(
      "config",
      "Prisma 7 needs a prisma.config.ts at the project root (schema path, datasource URL, shadow database URL).",
      null,
    );
  }
  const schemaPath: string = resolveSchemaPath(projectDir, options.schema, config, prisma);
  const datasource: DatasourceBlock = readDatasourceBlock(schemaPath);
  const env: Record<string, string> = projectEnv(projectDir, schemaPath, prisma);
  const databaseUrl: string | null =
    prisma.major === 7 ? (config?.datasource?.url ?? null) : resolveValue(datasource.url, env);
  return {
    projectDir,
    prisma,
    provider: datasource.provider,
    schemaPath,
    migrationsDir: resolveMigrationsDir(schemaPath, config),
    configPath: config === null ? null : config.loadedFromFile,
    databaseUrl,
    shadow: resolveShadow(prisma, datasource, config, env, options.shadowDatabaseUrl),
  };
}

async function loadPrismaConfig(prisma: PrismaInstallation, projectDir: string): Promise<LoadedPrismaConfig | null> {
  const packageJsonPath: string | null = findPackageJson(prisma.packageDir, "@prisma/config");
  if (packageJsonPath === null) {
    throw new SafeMigrateError("config", `@prisma/config was not found next to Prisma ${prisma.version}.`, null);
  }
  const packageJson: PackageJsonWithMain = JSON.parse(readFileSync(packageJsonPath, "utf8")) as PackageJsonWithMain;
  const entry: string = join(dirname(packageJsonPath), packageJson.main);
  // The one dynamic import of the tool: Prisma's own config loader, from the project's installation.
  const configModule: PrismaConfigModule = (await import(pathToFileURL(entry).href)) as PrismaConfigModule;
  const loaded: ConfigFromFile = await configModule.loadConfigFromFile({ configRoot: projectDir });
  if (loaded.error !== undefined) {
    if (loaded.error._tag === CONFIG_NOT_FOUND) {
      return null;
    }
    throw new SafeMigrateError(
      "config",
      `Could not load the Prisma config file ${loaded.resolvedPath ?? projectDir}.`,
      loaded.error.error?.message ?? loaded.error._tag,
    );
  }
  if (loaded.config === undefined || loaded.resolvedPath === null) {
    return null;
  }
  return loaded.config;
}

function resolveSchemaPath(
  projectDir: string,
  option: string | null,
  config: LoadedPrismaConfig | null,
  prisma: PrismaInstallation,
): string {
  if (option !== null) {
    return existingPath(resolve(projectDir, option), "--schema");
  }
  if (config?.schema !== undefined) {
    return existingPath(config.schema, "the schema path of prisma.config.ts");
  }
  const fromPackageJson: string | null = prisma.major === 6 ? packageJsonSchema(projectDir) : null;
  if (fromPackageJson !== null) {
    return existingPath(fromPackageJson, 'the "prisma.schema" field of package.json');
  }
  const found: string | undefined = PRISMA_DEFAULT_SCHEMA_PATHS.map((path) => join(projectDir, path)).find((path) =>
    existsSync(path),
  );
  if (found === undefined) {
    throw new SafeMigrateError(
      "config",
      `No Prisma schema found (looked at ${PRISMA_DEFAULT_SCHEMA_PATHS.join(", ")}). Pass it with --schema.`,
      null,
    );
  }
  return found;
}

function packageJsonSchema(projectDir: string): string | null {
  const path: string = join(projectDir, "package.json");
  if (!existsSync(path)) {
    return null;
  }
  const packageJson: ProjectPackageJson = JSON.parse(readFileSync(path, "utf8")) as ProjectPackageJson;
  const schema: string | undefined = packageJson.prisma?.schema;
  return schema === undefined ? null : resolve(projectDir, schema);
}

function existingPath(path: string, origin: string): string {
  if (!existsSync(path)) {
    throw new SafeMigrateError("config", `The schema path given by ${origin} does not exist: ${path}.`, null);
  }
  return path;
}

/** Prisma's convention: `migrations` next to the schema file, or inside a multi-file schema folder. */
function resolveMigrationsDir(schemaPath: string, config: LoadedPrismaConfig | null): string {
  const configured: string | undefined = config?.migrations?.path;
  if (configured !== undefined) {
    return configured;
  }
  const schemaDir: string = statSync(schemaPath).isDirectory() ? schemaPath : dirname(schemaPath);
  return join(schemaDir, MIGRATIONS_DIR_NAME);
}

/**
 * Prisma 6 reads `.env` next to the project and next to the schema; real environment variables win.
 * Prisma 7 does not load `.env` (prisma.config.ts does it explicitly), so only the environment counts.
 */
function projectEnv(projectDir: string, schemaPath: string, prisma: PrismaInstallation): Record<string, string> {
  const fromFiles: Record<string, string> = {};
  if (prisma.major === 6) {
    const schemaDir: string = statSync(schemaPath).isDirectory() ? schemaPath : dirname(schemaPath);
    for (const dir of [schemaDir, projectDir]) {
      const file: string = join(dir, ENV_FILE_NAME);
      if (existsSync(file)) {
        Object.assign(fromFiles, parseEnv(readFileSync(file, "utf8")));
      }
    }
  }
  const fromProcess: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  return { ...fromFiles, ...fromProcess };
}

function resolveValue(value: DatasourceValue | null, env: Record<string, string>): string | null {
  if (value === null) {
    return null;
  }
  if (value.kind === "literal") {
    return value.value;
  }
  const resolved: string | undefined = env[value.name];
  if (resolved === undefined) {
    throw new SafeMigrateError("config", `The environment variable ${value.name} used by the schema is not set.`, null);
  }
  return resolved;
}

function resolveShadow(
  prisma: PrismaInstallation,
  datasource: DatasourceBlock,
  config: LoadedPrismaConfig | null,
  env: Record<string, string>,
  option: string | null,
): ShadowDatabase {
  if (datasource.provider === "sqlite") {
    return { kind: "not-needed" };
  }
  const configured: string | undefined = config?.datasource?.shadowDatabaseUrl;
  if (prisma.major === 7) {
    if (option !== null) {
      throw new SafeMigrateError(
        "usage",
        "With Prisma 7, set the shadow database URL in prisma.config.ts (datasource.shadowDatabaseUrl), not with --shadow-database-url.",
        null,
      );
    }
    if (configured === undefined) {
      throw new SafeMigrateError(
        "config",
        "A shadow database is required: set datasource.shadowDatabaseUrl in prisma.config.ts to a dedicated, throwaway database.",
        null,
      );
    }
    return { kind: "from-config", url: configured };
  }
  const url: string | null = option ?? resolveValue(datasource.shadowDatabaseUrl, env) ?? configured ?? null;
  if (url === null) {
    throw new SafeMigrateError(
      "config",
      'A shadow database is required: add shadowDatabaseUrl = env("SHADOW_DATABASE_URL") to the datasource block ' +
        "of the schema, or pass --shadow-database-url, pointing to a dedicated, throwaway database.",
      null,
    );
  }
  return { kind: "url", url };
}
