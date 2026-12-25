import { withTempDir } from "../fs/temp.ts";
import { adapterFor } from "../prisma/adapters.ts";
import { diff } from "../prisma/diff.ts";
import { runPrismaOrThrow } from "../prisma/runner.ts";
import { hasGeneratorBlock } from "../prisma/schema-file.ts";
import { SafeMigrateError } from "../errors.ts";
import { fullHistoryCopy, guardMainDatabase, guardShadowDatabase, prismaInfo } from "./shared.ts";
import type { CommandEnvironment } from "./shared.ts";
import type { PrismaAdapter } from "../prisma/adapters.ts";
import type { CommandResult, DiffResult, PrismaInfo } from "../types.ts";

/**
 * Applies pending migrations to the local database, then checks it matches the history: a difference
 * means it was changed outside migrations (db push, manual SQL). Nothing is ever reset.
 */
export async function applyCommand(environment: CommandEnvironment): Promise<CommandResult> {
  const { context } = environment;
  if (context.databaseUrl === null) {
    throw new SafeMigrateError("config", "No database URL is configured: nothing to apply the migrations to.", null);
  }
  guardMainDatabase(environment);
  guardShadowDatabase(environment);
  const info: PrismaInfo = prismaInfo(context);
  const adapter: PrismaAdapter = adapterFor(context.prisma.major);
  await runPrismaOrThrow(context.prisma.entry, adapter.deployArgs(context), context.projectDir);
  const drift: DiffResult = await withTempDir((dir) =>
    diff(context, { kind: "migrations", dir: fullHistoryCopy(context, dir, "history") }, { kind: "database" }),
  );
  if (drift.kind === "changes") {
    return { status: "drift", prisma: info, sql: drift.sql };
  }
  if (hasGeneratorBlock(context.schemaPath)) {
    await runPrismaOrThrow(context.prisma.entry, adapter.generateArgs(context), context.projectDir);
  }
  return { status: "applied", prisma: info };
}
