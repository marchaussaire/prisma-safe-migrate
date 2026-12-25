import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SafeMigrateError } from "../errors.ts";
import { withTempDir } from "../fs/temp.ts";
import { adapterFor } from "./adapters.ts";
import { prismaFailure, runPrisma } from "./runner.ts";
import type { PrismaRun } from "./runner.ts";
import type { DiffResult, DiffSource, ProjectContext } from "../types.ts";

const OUTPUT_FILE: string = "diff.sql";
const EXIT_NO_DIFFERENCE: number = 0;
const EXIT_DIFFERENCES: number = 2;

/**
 * `prisma migrate diff` from `from` to `to`. The SQL is always read from the file Prisma writes: a
 * missing file is an error, never "no difference" (Prisma 7 without a config file exits 0 silently).
 */
export function diff(context: ProjectContext, from: DiffSource, to: DiffSource): Promise<DiffResult> {
  return withTempDir(async (dir) => {
    const outputFile: string = join(dir, OUTPUT_FILE);
    const args: string[] = adapterFor(context.prisma.major).diffArgs(context, from, to, outputFile);
    const run: PrismaRun = await runPrisma(context.prisma.entry, args, context.projectDir);
    if (run.exitCode !== EXIT_NO_DIFFERENCE && run.exitCode !== EXIT_DIFFERENCES) {
      throw prismaFailure(args, run);
    }
    if (!existsSync(outputFile)) {
      throw new SafeMigrateError(
        "prisma",
        `prisma migrate diff exited with code ${run.exitCode} but wrote no output. Check the Prisma configuration.`,
        `${run.stdout}${run.stderr}`.trim(),
      );
    }
    if (run.exitCode === EXIT_NO_DIFFERENCE) {
      return { kind: "empty" };
    }
    return { kind: "changes", sql: readFileSync(outputFile, "utf8") };
  });
}
