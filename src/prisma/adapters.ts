import { SafeMigrateError } from "../errors.ts";
import type { DiffSource, PrismaMajor, ProjectContext } from "../types.ts";

/**
 * Translates intentions into Prisma CLI arguments. Commands never know Prisma option names: the
 * differences between Prisma 6 and 7 live here only (see docs/compatibility.md).
 */
export interface PrismaAdapter {
  /** `migrate diff` rendering SQL into `outputFile`, with `--exit-code` (0: no difference, 2: differences). */
  diffArgs(context: ProjectContext, from: DiffSource, to: DiffSource, outputFile: string): string[];
  deployArgs(context: ProjectContext): string[];
  generateArgs(context: ProjectContext): string[];
}

type Side = "from" | "to";

const DIFF_COMMON: readonly string[] = ["migrate", "diff"];
const DIFF_OUTPUT_FLAGS: readonly string[] = ["--script", "--exit-code"];

const prisma6: PrismaAdapter = {
  diffArgs(context, from, to, outputFile) {
    const args: string[] = [
      ...DIFF_COMMON,
      ...prisma6Side(context, "from", from),
      ...prisma6Side(context, "to", to),
      ...DIFF_OUTPUT_FLAGS,
      "--output",
      outputFile,
    ];
    if (from.kind === "migrations" || to.kind === "migrations") {
      args.push(...prisma6Shadow(context));
    }
    return [...args, ...configFlag(context)];
  },
  deployArgs(context) {
    return ["migrate", "deploy", "--schema", context.schemaPath, ...configFlag(context)];
  },
  generateArgs(context) {
    return ["generate", "--schema", context.schemaPath, ...configFlag(context)];
  },
};

const prisma7: PrismaAdapter = {
  diffArgs(context, from, to, outputFile) {
    return [
      ...DIFF_COMMON,
      ...prisma7Side("from", from),
      ...prisma7Side("to", to),
      ...DIFF_OUTPUT_FLAGS,
      "--output",
      outputFile,
      ...requiredConfigFlag(context),
    ];
  },
  deployArgs(context) {
    return ["migrate", "deploy", ...requiredConfigFlag(context)];
  },
  generateArgs(context) {
    return ["generate", ...requiredConfigFlag(context)];
  },
};

export function adapterFor(major: PrismaMajor): PrismaAdapter {
  switch (major) {
    case 6:
      return prisma6;
    case 7:
      return prisma7;
  }
}

function prisma6Side(context: ProjectContext, side: Side, source: DiffSource): string[] {
  switch (source.kind) {
    case "empty":
      return [`--${side}-empty`];
    case "migrations":
      return [`--${side}-migrations`, source.dir];
    case "schema":
      return [`--${side}-schema-datamodel`, source.path];
    case "database":
      return [`--${side}-url`, requiredDatabaseUrl(context)];
  }
}

function prisma7Side(side: Side, source: DiffSource): string[] {
  switch (source.kind) {
    case "empty":
      return [`--${side}-empty`];
    case "migrations":
      return [`--${side}-migrations`, source.dir];
    case "schema":
      return [`--${side}-schema`, source.path];
    case "database":
      return [`--${side}-config-datasource`];
  }
}

function prisma6Shadow(context: ProjectContext): string[] {
  switch (context.shadow.kind) {
    case "not-needed":
      return [];
    case "url":
      return ["--shadow-database-url", context.shadow.url];
    case "from-config":
      throw new Error("Internal error: Prisma 6 needs an explicit shadow database URL.");
  }
}

function configFlag(context: ProjectContext): string[] {
  return context.configPath === null ? [] : ["--config", context.configPath];
}

/** Prisma 7 without a config file exits 0 and writes nothing: the config is always passed explicitly. */
function requiredConfigFlag(context: ProjectContext): string[] {
  if (context.configPath === null) {
    throw new Error("Internal error: Prisma 7 requires a prisma.config.ts, checked when loading the project.");
  }
  return ["--config", context.configPath];
}

function requiredDatabaseUrl(context: ProjectContext): string {
  if (context.databaseUrl === null) {
    throw new SafeMigrateError(
      "config",
      "No database URL is configured: set the datasource URL (DATABASE_URL) of the project.",
      null,
    );
  }
  return context.databaseUrl;
}
