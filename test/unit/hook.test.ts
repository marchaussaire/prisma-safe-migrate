import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { SpawnSyncReturns } from "node:child_process";

const HOOK: string = join(
  resolve(import.meta.dirname, "../.."),
  "integrations/claude-code/hooks/block-prisma-migrate.mjs",
);

function runHook(command: string): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    encoding: "utf8",
  });
}

describe("Claude Code hook", () => {
  it.each([
    "npx prisma migrate dev --name init",
    "cd backend && npx prisma migrate reset --force",
    "pnpm prisma db push",
    "npx prisma migrate deploy --accept-data-loss",
  ])("blocks %s", (command) => {
    const run: SpawnSyncReturns<string> = runHook(command);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("prisma-safe-migrate");
  });

  it.each([
    "npx prisma-safe-migrate create init --apply --json",
    "npx prisma generate",
    "npx prisma migrate deploy",
    "ls",
  ])("lets %s through", (command) => {
    expect(runHook(command).status).toBe(0);
  });
});
