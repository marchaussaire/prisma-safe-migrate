#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook (matcher: "Bash"). Blocks the Prisma commands that are interactive or
 * destructive, and tells the agent to use prisma-safe-migrate instead. Exit code 2 blocks the tool call
 * and sends stderr back to Claude.
 */
import { readFileSync } from "node:fs";

const BLOCKED = [
  {
    pattern: /\bprisma\s+migrate\s+dev\b/,
    reason: "`prisma migrate dev` is interactive and fails without a terminal.",
  },
  { pattern: /\bprisma\s+migrate\s+reset\b/, reason: "`prisma migrate reset` drops the whole database." },
  { pattern: /\bprisma\s+db\s+push\b/, reason: "`prisma db push` changes the database without writing a migration." },
  { pattern: /--accept-data-loss\b|--force-reset\b/, reason: "this flag lets Prisma destroy data." },
];

const input = JSON.parse(readFileSync(0, "utf8"));
const command = typeof input?.tool_input?.command === "string" ? input.tool_input.command : "";
const blocked = BLOCKED.find(({ pattern }) => pattern.test(command));

if (blocked !== undefined) {
  process.stderr.write(
    `Blocked: ${blocked.reason}\n` +
      "Use prisma-safe-migrate instead: `npx prisma-safe-migrate create <name> --apply --json` after a schema change, " +
      "`npx prisma-safe-migrate apply --json` to apply pending migrations. If it reports data loss or drift, ask the user.\n",
  );
  process.exit(2);
}
