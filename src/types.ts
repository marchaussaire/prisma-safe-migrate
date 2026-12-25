/** Shared types. Every type used by more than one module lives here. */

export type PrismaMajor = 6 | 7;

export type Provider = "postgresql" | "mysql" | "sqlite";

/** Where the shadow database comes from. SQLite needs none; Prisma 7 reads it from prisma.config.ts itself. */
export type ShadowDatabase =
  { kind: "not-needed" } | { kind: "url"; url: string } | { kind: "from-config"; url: string };

export interface PrismaInstallation {
  /** Absolute path of the Prisma CLI JavaScript entry point, run with the current Node binary. */
  entry: string;
  /** Absolute path of the installed prisma package directory. */
  packageDir: string;
  version: string;
  major: PrismaMajor;
}

export interface ProjectContext {
  projectDir: string;
  prisma: PrismaInstallation;
  provider: Provider;
  /** Absolute path of the schema file, or of the folder of a multi-file schema. */
  schemaPath: string;
  migrationsDir: string;
  /** Absolute path of prisma.config.ts, or null when the project has none (allowed with Prisma 6 only). */
  configPath: string | null;
  /** Null when no URL is configured: only commands touching the main database require it. */
  databaseUrl: string | null;
  shadow: ShadowDatabase;
}

/** One side of a `prisma migrate diff`. */
export type DiffSource =
  { kind: "empty" } | { kind: "migrations"; dir: string } | { kind: "schema"; path: string } | { kind: "database" };

export type DiffResult = { kind: "empty" } | { kind: "changes"; sql: string };

export interface ColumnDefinition {
  name: string;
  /** Type as rendered by Prisma's introspection, upper-cased (e.g. `TEXT`, `VARCHAR(191)`, `"public"."Role"`). */
  type: string;
  notNull: boolean;
  /** True when the column gets a value without being given one (DEFAULT, auto-increment, serial, generated). */
  hasDefault: boolean;
  /** Values of a MySQL inline `ENUM(…)` type, null for any other type. */
  enumValues: string[] | null;
}

export interface TableDefinition {
  name: string;
  columns: Map<string, ColumnDefinition>;
}

/** Unique index or constraint: a table and its columns. */
export interface UniqueKey {
  table: string;
  columns: string[];
}

/** The database structure a migration history produces, parsed from Prisma's canonical DDL. */
export interface Structure {
  tables: Map<string, TableDefinition>;
  /** PostgreSQL enum types and their values. */
  enums: Map<string, string[]>;
  uniqueKeys: UniqueKey[];
}

export type Severity = "data-loss" | "warning";

export type RuleId =
  | "drop-table"
  | "drop-column"
  | "alter-column-type"
  | "drop-enum-value"
  | "delete-statement"
  | "set-not-null"
  | "add-required-column"
  | "add-unique"
  | "rename-suspected"
  | "update-statement";

/** What a finding is about. */
export type FindingTarget =
  | { kind: "table"; table: string }
  | { kind: "column"; table: string; column: string }
  | { kind: "column-change"; table: string; column: string; before: string; after: string }
  | { kind: "enum"; name: string; removed: string[] }
  | { kind: "unique"; table: string; columns: string[] }
  | { kind: "rename"; table: string; from: string; to: string }
  | { kind: "statement"; table: string; statement: string };

export interface Finding {
  rule: RuleId;
  severity: Severity;
  target: FindingTarget;
  message: string;
  acknowledged: boolean;
}

/** `--allow <rule>:<target>`. */
export interface Allowance {
  rule: RuleId;
  target: string;
}

/** `--rename <old>:<new>`. */
export type Rename =
  { kind: "column"; table: string; from: string; to: string } | { kind: "table"; from: string; to: string };

/** A migration not written yet: its folder name and SQL. */
export interface CandidateMigration {
  folder: string;
  sql: string;
}

export interface WrittenMigration {
  name: string;
  directory: string;
  sql: string;
}

export interface PrismaInfo {
  version: string;
  provider: Provider;
}

export type CommandName = "create" | "apply" | "check" | "review";

/** The outcome of a command, rendered as text or JSON by the CLI. */
export type CommandResult =
  | { status: "created"; prisma: PrismaInfo; migration: WrittenMigration; findings: Finding[]; applied: boolean }
  | { status: "applied"; prisma: PrismaInfo }
  | { status: "nothing-to-do"; prisma: PrismaInfo }
  | { status: "in-sync"; prisma: PrismaInfo }
  | { status: "reviewed"; prisma: PrismaInfo; findings: Finding[] }
  | { status: "blocked"; prisma: PrismaInfo; findings: Finding[]; next: string[] }
  | { status: "drift"; prisma: PrismaInfo; sql: string }
  | { status: "out-of-sync"; prisma: PrismaInfo; sql: string }
  | { status: "verification-failed"; prisma: PrismaInfo; sql: string };

export type CommandStatus = CommandResult["status"] | "refused" | "error";

/** Why the tool stopped before producing a CommandResult. */
export type SafeMigrateErrorKind = "usage" | "config" | "prisma" | "refused";
