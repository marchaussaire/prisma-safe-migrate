import { join } from "node:path";
import { parseDdl } from "../analysis/ddl.ts";
import { copyHistory } from "../migrations/store.ts";
import { diff } from "../prisma/diff.ts";
import { assertDistinctDatabases, assertLocalDatabase } from "../safety/urls.ts";
import type { CandidateMigration, DiffResult, PrismaInfo, ProjectContext, Structure } from "../types.ts";

export interface CommandEnvironment {
  context: ProjectContext;
  /** `--allow-host` values. */
  allowedHosts: readonly string[];
}

const EMPTY_STRUCTURE: Structure = { tables: new Map(), enums: new Map(), uniqueKeys: [] };

export function prismaInfo(context: ProjectContext): PrismaInfo {
  return { version: context.prisma.version, provider: context.provider };
}

/** Prisma resets the shadow database: it must be local and distinct from the main database. */
export function guardShadowDatabase(environment: CommandEnvironment): void {
  const { context, allowedHosts } = environment;
  if (context.shadow.kind === "not-needed") {
    return;
  }
  assertLocalDatabase(context.shadow.url, "shadow database", allowedHosts);
  if (context.databaseUrl !== null) {
    assertDistinctDatabases(context.databaseUrl, context.shadow.url);
  }
}

/** The main database must be local, or its host explicitly allowed. */
export function guardMainDatabase(environment: CommandEnvironment): string {
  const { context, allowedHosts } = environment;
  if (context.databaseUrl === null) {
    throw new Error("Internal error: guardMainDatabase called without a database URL.");
  }
  assertLocalDatabase(context.databaseUrl, "database", allowedHosts);
  return context.databaseUrl;
}

/**
 * Writes a copy of the history into `dir` (the folders `keep` accepts, plus `candidate`), always with
 * a lock file, and returns its path. Diffs run on such copies, never on the project folder itself.
 */
export function historyCopy(
  context: ProjectContext,
  dir: string,
  keep: (folder: string) => boolean,
  candidate: CandidateMigration | null,
): string {
  copyHistory(context.migrationsDir, dir, context.provider, keep, candidate);
  return dir;
}

/** The structure a migration history produces, from Prisma's canonical DDL. */
export async function historyStructure(context: ProjectContext, historyDir: string): Promise<Structure> {
  const result: DiffResult = await diff(context, { kind: "empty" }, { kind: "migrations", dir: historyDir });
  return result.kind === "empty" ? EMPTY_STRUCTURE : parseDdl(result.sql);
}

/** Copies the whole history into `<dir>/<name>` and returns that path. */
export function fullHistoryCopy(context: ProjectContext, dir: string, name: string): string {
  return historyCopy(context, join(dir, name), () => true, null);
}
