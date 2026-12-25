import { SafeMigrateError } from "../errors.ts";

const NAME_PATTERN: RegExp = /^[a-z0-9]+(_[a-z0-9]+)*$/;
const TIMESTAMP_PATTERN: RegExp = /^(\d{14})_/;
const NON_ALPHANUMERIC: RegExp = /[^a-z0-9]+/g;
const EDGE_UNDERSCORES: RegExp = /^_+|_+$/g;
const CAMEL_BOUNDARY: RegExp = /([a-z0-9])([A-Z])/g;

/** Migration names are snake_case. An invalid name is refused with a suggestion, never rewritten silently. */
export function assertValidName(name: string): void {
  if (NAME_PATTERN.test(name)) {
    return;
  }
  const suggestion: string = name
    .replace(CAMEL_BOUNDARY, "$1_$2")
    .toLowerCase()
    .replace(NON_ALPHANUMERIC, "_")
    .replace(EDGE_UNDERSCORES, "");
  const hint: string = suggestion === "" ? "" : ` Try "${suggestion}".`;
  throw new SafeMigrateError("usage", `Invalid migration name "${name}": use snake_case (a-z, 0-9, _).${hint}`, null);
}

/** `YYYYMMDDHHMMSS` in UTC, the format of Prisma migration folders. */
export function formatTimestamp(date: Date): string {
  const parts: number[] = [
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
  ];
  return parts.map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0")).join("");
}

/**
 * The folder name of a new migration. Prisma applies migrations in folder name order, so the new one
 * must sort after every existing folder: when the latest existing timestamp is not before `now` (clock
 * skew, a teammate's migration), the new timestamp is the latest one plus one second.
 */
export function migrationFolderName(name: string, now: Date, existingFolders: readonly string[]): string {
  const latest: string | undefined = existingFolders
    .map((folder) => TIMESTAMP_PATTERN.exec(folder)?.[1])
    .filter((timestamp) => timestamp !== undefined)
    .sort()
    .at(-1);
  const current: string = formatTimestamp(now);
  const timestamp: string = latest === undefined || current > latest ? current : formatTimestamp(nextSecond(latest));
  return `${timestamp}_${name}`;
}

function nextSecond(timestamp: string): Date {
  const date: Date = new Date(
    Date.UTC(
      Number(timestamp.slice(0, 4)),
      Number(timestamp.slice(4, 6)) - 1,
      Number(timestamp.slice(6, 8)),
      Number(timestamp.slice(8, 10)),
      Number(timestamp.slice(10, 12)),
      Number(timestamp.slice(12, 14)),
    ),
  );
  return new Date(date.getTime() + 1000);
}
