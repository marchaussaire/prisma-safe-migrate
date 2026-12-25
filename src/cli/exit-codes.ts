import type { CommandStatus } from "../types.ts";

/** Single source of truth for exit codes, used by the CLI, the docs and the tests. */
export const EXIT_CODES: Record<CommandStatus, number> = {
  created: 0,
  applied: 0,
  "nothing-to-do": 0,
  "in-sync": 0,
  reviewed: 0,
  error: 1,
  blocked: 2,
  drift: 3,
  "out-of-sync": 4,
  refused: 5,
  "verification-failed": 6,
};
