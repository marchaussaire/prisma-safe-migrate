import { join } from "node:path";
import { analyzeMigration, assertAllowancesMatch, blockingFindings } from "../analysis/analyze.ts";
import { allowTarget } from "../analysis/rules.ts";
import { SafeMigrateError } from "../errors.ts";
import { withTempDir } from "../fs/temp.ts";
import { assertValidName, migrationFolderName } from "../migrations/naming.ts";
import { assertLockMatches, listMigrationFolders, migrationFileContent, writeMigration } from "../migrations/store.ts";
import { diff } from "../prisma/diff.ts";
import { renameSql } from "../rename/sql.ts";
import { applyCommand } from "./apply.ts";
import { guardShadowDatabase, historyCopy, historyStructure, prismaInfo } from "./shared.ts";
import type { CommandEnvironment } from "./shared.ts";
import type {
  Allowance,
  CandidateMigration,
  CommandResult,
  DiffResult,
  DiffSource,
  Finding,
  PrismaInfo,
  ProjectContext,
  Rename,
  Structure,
  WrittenMigration,
} from "../types.ts";

export interface CreateOptions {
  name: string;
  allowances: readonly Allowance[];
  renames: readonly Rename[];
  apply: boolean;
}

/** Outcome of the work done in the temporary directory, before anything is written to the project. */
type Preparation =
  | { kind: "nothing-to-do" }
  | { kind: "verification-failed"; sql: string }
  | { kind: "analyzed"; candidate: CandidateMigration; findings: Finding[] };

const PREFIX_COMMAND: string = "npx prisma-safe-migrate create";

/**
 * Generates the migration from the history (replayed on the shadow database, never from the local
 * database), applies the declared renames, verifies the result reproduces the schema, analyzes it,
 * and writes it only when nothing blocks.
 */
export async function createCommand(environment: CommandEnvironment, options: CreateOptions): Promise<CommandResult> {
  const { context } = environment;
  assertValidName(options.name);
  guardShadowDatabase(environment);
  assertLockMatches(context.migrationsDir, context.provider);
  const info: PrismaInfo = prismaInfo(context);
  const folders: string[] = listMigrationFolders(context.migrationsDir);
  const folder: string = migrationFolderName(options.name, new Date(), folders);
  const preparation: Preparation = await withTempDir((dir) => prepare(context, options, folder, dir));

  switch (preparation.kind) {
    case "nothing-to-do":
      return { status: "nothing-to-do", prisma: info };
    case "verification-failed":
      return { status: "verification-failed", prisma: info, sql: preparation.sql };
    case "analyzed":
      break;
  }
  const blocking: Finding[] = blockingFindings(preparation.findings);
  if (blocking.length > 0) {
    return {
      status: "blocked",
      prisma: info,
      findings: preparation.findings,
      next: nextCommands(options, preparation.findings),
    };
  }
  const acknowledged: Finding[] = preparation.findings.filter((finding) => finding.acknowledged);
  const directory: string = writeMigration(
    context.migrationsDir,
    folder,
    migrationFileContent(preparation.candidate.sql, acknowledged),
    context.provider,
  );
  const migration: WrittenMigration = { name: folder, directory, sql: preparation.candidate.sql };
  if (!options.apply) {
    return { status: "created", prisma: info, migration, findings: preparation.findings, applied: false };
  }
  const applied: CommandResult = await applyCommand(environment);
  if (applied.status !== "applied") {
    return applied;
  }
  return { status: "created", prisma: info, migration, findings: preparation.findings, applied: true };
}

async function prepare(
  context: ProjectContext,
  options: CreateOptions,
  folder: string,
  dir: string,
): Promise<Preparation> {
  const schema: DiffSource = { kind: "schema", path: context.schemaPath };
  const beforeDir: string = historyCopy(context, join(dir, "before"), () => true, null);
  const generated: DiffResult = await diff(context, { kind: "migrations", dir: beforeDir }, schema);
  if (generated.kind === "empty") {
    if (options.renames.length > 0) {
      throw new SafeMigrateError("usage", "--rename was given but the schema has no change to migrate.", null);
    }
    return { kind: "nothing-to-do" };
  }
  const sql: string =
    options.renames.length === 0 ? generated.sql : await sqlWithRenames(context, options, folder, dir);
  const candidate: CandidateMigration = { folder, sql };
  const afterDir: string = historyCopy(context, join(dir, "after"), () => true, candidate);
  const verification: DiffResult = await diff(context, { kind: "migrations", dir: afterDir }, schema);
  if (verification.kind === "changes") {
    return { kind: "verification-failed", sql: verification.sql };
  }
  const before: Structure = await historyStructure(context, beforeDir);
  const after: Structure = await historyStructure(context, afterDir);
  const findings: Finding[] = analyzeMigration({
    before,
    after,
    sql,
    renames: options.renames,
    allowances: options.allowances,
  });
  assertAllowancesMatch(options.allowances, findings);
  return { kind: "analyzed", candidate, findings };
}

/** Renames first, then whatever Prisma still needs from the renamed state. */
async function sqlWithRenames(
  context: ProjectContext,
  options: CreateOptions,
  folder: string,
  dir: string,
): Promise<string> {
  const renames: string = renameSql(context.provider, options.renames);
  const stagedDir: string = historyCopy(context, join(dir, "staged"), () => true, { folder, sql: renames });
  const rest: DiffResult = await diff(
    context,
    { kind: "migrations", dir: stagedDir },
    { kind: "schema", path: context.schemaPath },
  );
  return rest.kind === "empty" ? renames : `${renames}\n${rest.sql}`;
}

/**
 * Commands to re-run with, keeping the options already given: one adding the suspected renames, one
 * acknowledging every blocking change.
 */
function nextCommands(options: CreateOptions, findings: readonly Finding[]): string[] {
  const base: string[] = [
    PREFIX_COMMAND,
    options.name,
    ...options.renames.map((rename) => `--rename ${renameArgument(rename)}`),
    ...options.allowances.map((allowance) => `--allow ${allowance.rule}:${allowance.target}`),
    ...(options.apply ? ["--apply"] : []),
  ];
  const suspected: string[] = findings.flatMap((finding) =>
    finding.rule === "rename-suspected" && finding.target.kind === "rename"
      ? [`--rename ${finding.target.table}.${finding.target.from}:${finding.target.to}`]
      : [],
  );
  const allows: string[] = blockingFindings(findings).map(
    (finding) => `--allow ${finding.rule}:${allowTarget(finding.target)}`,
  );
  const commands: string[] = suspected.length > 0 ? [[...base, ...suspected].join(" ")] : [];
  return [...commands, [...base, ...allows].join(" ")];
}

function renameArgument(rename: Rename): string {
  return rename.kind === "table" ? `${rename.from}:${rename.to}` : `${rename.table}.${rename.from}:${rename.to}`;
}
