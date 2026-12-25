import { execFile } from "node:child_process";
import { SafeMigrateError } from "../errors.ts";
import { assertAllowedPrismaCommand } from "../safety/commands.ts";
import type { ChildProcess, ExecException } from "node:child_process";

export interface PrismaRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const MAX_OUTPUT_BYTES: number = 64 * 1024 * 1024;

/**
 * Runs the project's Prisma CLI with the current Node binary, without a shell. Stdin is closed at once,
 * so Prisma can never wait for an answer. Only commands of the closed list can run.
 */
export function runPrisma(entry: string, args: readonly string[], cwd: string): Promise<PrismaRun> {
  assertAllowedPrismaCommand(args);
  return new Promise<PrismaRun>((resolve, reject) => {
    const child: ChildProcess = execFile(
      process.execPath,
      [entry, ...args],
      {
        cwd,
        env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: "utf8",
      },
      (error: ExecException | null, stdout: string, stderr: string) => {
        if (error === null) {
          resolve({ exitCode: 0, stdout, stderr });
          return;
        }
        if (typeof error.code === "number") {
          resolve({ exitCode: error.code, stdout, stderr });
          return;
        }
        reject(
          new SafeMigrateError("prisma", `Could not run Prisma (prisma ${args.join(" ")}): ${error.message}`, stderr),
        );
      },
    );
    child.stdin?.end();
  });
}

/** Runs Prisma and turns any non-zero exit code into a `prisma` error carrying Prisma's own output. */
export async function runPrismaOrThrow(entry: string, args: readonly string[], cwd: string): Promise<PrismaRun> {
  const run: PrismaRun = await runPrisma(entry, args, cwd);
  if (run.exitCode !== 0) {
    throw prismaFailure(args, run);
  }
  return run;
}

export function prismaFailure(args: readonly string[], run: PrismaRun): SafeMigrateError {
  return new SafeMigrateError(
    "prisma",
    `prisma ${args.slice(0, 2).join(" ")} failed (exit code ${run.exitCode}).`,
    `${run.stdout}${run.stderr}`.trim(),
  );
}
