import { withTempDir } from "../fs/temp.ts";
import { diff } from "../prisma/diff.ts";
import { fullHistoryCopy, guardShadowDatabase, prismaInfo } from "./shared.ts";
import type { CommandEnvironment } from "./shared.ts";
import type { CommandResult, DiffResult } from "../types.ts";

/** For CI: fails when the schema has changes no migration covers. */
export async function checkCommand(environment: CommandEnvironment): Promise<CommandResult> {
  const { context } = environment;
  guardShadowDatabase(environment);
  const result: DiffResult = await withTempDir((dir) =>
    diff(
      context,
      { kind: "migrations", dir: fullHistoryCopy(context, dir, "history") },
      { kind: "schema", path: context.schemaPath },
    ),
  );
  return result.kind === "empty"
    ? { status: "in-sync", prisma: prismaInfo(context) }
    : { status: "out-of-sync", prisma: prismaInfo(context), sql: result.sql };
}
