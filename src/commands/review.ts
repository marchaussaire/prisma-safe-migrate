import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { analyzeMigration, assertAllowancesMatch, blockingFindings } from "../analysis/analyze.ts";
import { allowTarget } from "../analysis/rules.ts";
import { SafeMigrateError } from "../errors.ts";
import { withTempDir } from "../fs/temp.ts";
import { listMigrationFolders, MIGRATION_FILE } from "../migrations/store.ts";
import { guardShadowDatabase, historyCopy, historyStructure, prismaInfo } from "./shared.ts";
import type { CommandEnvironment } from "./shared.ts";
import type { Allowance, CommandResult, Finding, ProjectContext, Structure } from "../types.ts";

export interface ReviewOptions {
  files: readonly string[];
  allowances: readonly Allowance[];
}

const PREFIX_COMMAND: string = "npx prisma-safe-migrate review";

/**
 * Analyzes existing migrations (typically the ones a pull request adds): for each one, the structure of
 * the history up to the previous migration is compared with the structure once it is included.
 */
export async function reviewCommand(environment: CommandEnvironment, options: ReviewOptions): Promise<CommandResult> {
  const { context } = environment;
  guardShadowDatabase(environment);
  const folders: string[] = options.files.map((file) => migrationFolderOf(context, file));
  const findings: Finding[] = [];
  for (const folder of [...new Set(folders)].sort()) {
    findings.push(...(await reviewFolder(context, folder, options.allowances)));
  }
  assertAllowancesMatch(options.allowances, findings);
  if (blockingFindings(findings).length > 0) {
    const allows: string[] = blockingFindings(findings).map(
      (finding) => `--allow ${finding.rule}:${allowTarget(finding.target)}`,
    );
    const next: string = [PREFIX_COMMAND, ...options.files, ...allows].join(" ");
    return { status: "blocked", prisma: prismaInfo(context), findings, next: [next] };
  }
  return { status: "reviewed", prisma: prismaInfo(context), findings };
}

function reviewFolder(context: ProjectContext, folder: string, allowances: readonly Allowance[]): Promise<Finding[]> {
  return withTempDir(async (dir) => {
    const beforeDir: string = historyCopy(context, join(dir, "before"), (candidate) => candidate < folder, null);
    const afterDir: string = historyCopy(context, join(dir, "after"), (candidate) => candidate <= folder, null);
    const before: Structure = await historyStructure(context, beforeDir);
    const after: Structure = await historyStructure(context, afterDir);
    const sql: string = readFileSync(join(context.migrationsDir, folder, MIGRATION_FILE), "utf8");
    return analyzeMigration({ before, after, sql, renames: [], allowances });
  });
}

/** A reviewed file must be `<migrations>/<folder>/migration.sql` of this project. */
function migrationFolderOf(context: ProjectContext, file: string): string {
  const path: string = resolve(file);
  const folder: string = basename(dirname(path));
  // Real paths on both sides: symlinked directories (e.g. /var → /private/var on macOS) must not matter.
  const insideMigrations: boolean =
    existsSync(path) &&
    existsSync(context.migrationsDir) &&
    dirname(dirname(realpathSync(path))) === realpathSync(context.migrationsDir);
  if (
    basename(path) !== MIGRATION_FILE ||
    !insideMigrations ||
    !listMigrationFolders(context.migrationsDir).includes(folder)
  ) {
    throw new SafeMigrateError(
      "usage",
      `${file} is not a migration of this project (expected ${relative(process.cwd(), context.migrationsDir)}/<folder>/${MIGRATION_FILE}).`,
      null,
    );
  }
  return folder;
}
