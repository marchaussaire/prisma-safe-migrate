import type { SafeMigrateErrorKind } from "./types.ts";

/**
 * The only error type modules throw on purpose. The CLI entry point turns it into an exit code and a
 * message; any other error is a bug and is reported as such.
 */
export class SafeMigrateError extends Error {
  readonly kind: SafeMigrateErrorKind;
  /** Raw output of a failed Prisma command, passed through untouched. */
  readonly details: string | null;

  constructor(kind: SafeMigrateErrorKind, message: string, details: string | null) {
    super(message);
    this.name = "SafeMigrateError";
    this.kind = kind;
    this.details = details;
  }
}
