import { parseArgs } from "node:util";
import { RULES } from "../analysis/rules.ts";
import { SafeMigrateError } from "../errors.ts";
import type { Allowance, Rename, RuleId } from "../types.ts";

/** A command that works on the Prisma project. */
export type ProjectCommand =
  | { command: "create"; name: string; allowances: Allowance[]; renames: Rename[]; apply: boolean }
  | { command: "apply" }
  | { command: "check" }
  | { command: "review"; files: string[]; allowances: Allowance[] };

export type ParsedCommand = ProjectCommand | { command: "help" } | { command: "version" };

export interface ParsedCli {
  command: ParsedCommand;
  json: boolean;
  allowedHosts: string[];
  schema: string | null;
  shadowDatabaseUrl: string | null;
}

interface RawValues {
  json?: boolean;
  allow?: string[];
  rename?: string[];
  apply?: boolean;
  "allow-host"?: string[];
  schema?: string;
  "shadow-database-url"?: string;
  help?: boolean;
  version?: boolean;
}

interface RawArgs {
  values: RawValues;
  positionals: string[];
}

const COLUMN_RENAME: RegExp = /^([^.:\s]+)\.([^.:\s]+):([^.:\s]+)$/;
const TABLE_RENAME: RegExp = /^([^.:\s]+):([^.:\s]+)$/;

export const HELP: string = `Usage: prisma-safe-migrate <command> [options]

Commands:
  create <name>      Generate, analyze, verify and write a new migration
  apply              Apply pending migrations to the local database, check drift, regenerate the client
  check              Fail when the schema has changes no migration covers (for CI)
  review <file...>   Analyze existing migration.sql files

Options:
  --json                     Machine-readable output on stdout
  --allow <rule>:<target>    Accept one destructive change, e.g. --allow drop-column:User.name (repeatable)
  --rename <old>:<new>       Declare a rename: User.name:fullName (column) or Post:Article (table) (repeatable)
  --apply                    (create) Apply the new migration to the local database
  --allow-host <host>        Accept a non-local database host, e.g. a Docker Compose service (repeatable)
  --schema <path>            Schema file or folder, when the Prisma configuration does not provide it
  --shadow-database-url <url>  (Prisma 6) Shadow database URL, when the schema does not configure it
  --help, --version
`;

/** Parses the command line. Any mistake is a `usage` error naming the problem. */
export function parseCli(argv: readonly string[]): ParsedCli {
  const { values, positionals } = parseRaw(argv);
  const [command, ...rest] = positionals;
  const common: Omit<ParsedCli, "command"> = {
    json: values.json === true,
    allowedHosts: values["allow-host"] ?? [],
    schema: values.schema ?? null,
    shadowDatabaseUrl: values["shadow-database-url"] ?? null,
  };
  if (values.help === true || command === "help") {
    return { ...common, command: { command: "help" } };
  }
  if (values.version === true) {
    return { ...common, command: { command: "version" } };
  }
  const allowances: Allowance[] = (values.allow ?? []).map(parseAllowance);
  const renames: Rename[] = (values.rename ?? []).map(parseRename);
  switch (command) {
    case "create":
      if (rest.length !== 1 || rest[0] === undefined) {
        throw usage("create takes exactly one migration name: prisma-safe-migrate create <name>");
      }
      return {
        ...common,
        command: { command: "create", name: rest[0], allowances, renames, apply: values.apply === true },
      };
    case "apply":
    case "check":
      assertNoExtra(command, rest, values);
      return { ...common, command: { command } };
    case "review":
      if (rest.length === 0) {
        throw usage("review takes at least one migration file: prisma-safe-migrate review <file...>");
      }
      if (renames.length > 0 || values.apply === true) {
        throw usage("review accepts --allow, not --rename or --apply.");
      }
      return { ...common, command: { command: "review", files: rest, allowances } };
    case undefined:
      throw usage(`No command given.\n\n${HELP}`);
    default:
      throw usage(`Unknown command "${command}".\n\n${HELP}`);
  }
}

function parseRaw(argv: readonly string[]): RawArgs {
  // parseArgs throws a TypeError on unknown options: converted into a usage error with the same message.
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: "boolean" },
        allow: { type: "string", multiple: true },
        rename: { type: "string", multiple: true },
        apply: { type: "boolean" },
        "allow-host": { type: "string", multiple: true },
        schema: { type: "string" },
        "shadow-database-url": { type: "string" },
        help: { type: "boolean" },
        version: { type: "boolean" },
      },
    });
  } catch (error) {
    throw usage(error instanceof Error ? error.message : String(error));
  }
}

function assertNoExtra(command: string, rest: readonly string[], values: RawValues): void {
  if (rest.length > 0 || values.allow !== undefined || values.rename !== undefined || values.apply === true) {
    throw usage(`${command} takes no argument and no --allow, --rename or --apply.`);
  }
}

function parseAllowance(raw: string): Allowance {
  const separator: number = raw.indexOf(":");
  const rule: string = separator === -1 ? raw : raw.slice(0, separator);
  const target: string = separator === -1 ? "" : raw.slice(separator + 1);
  if (!isRuleId(rule) || target === "") {
    throw usage(`Invalid --allow ${raw}: expected <rule>:<target>, e.g. --allow drop-column:User.name.`);
  }
  return { rule, target };
}

function parseRename(raw: string): Rename {
  const column: RegExpExecArray | null = COLUMN_RENAME.exec(raw);
  if (column?.[1] !== undefined && column[2] !== undefined && column[3] !== undefined) {
    return { kind: "column", table: column[1], from: column[2], to: column[3] };
  }
  const table: RegExpExecArray | null = TABLE_RENAME.exec(raw);
  if (table?.[1] !== undefined && table[2] !== undefined) {
    return { kind: "table", from: table[1], to: table[2] };
  }
  throw usage(`Invalid --rename ${raw}: expected Table.old:new (column) or Old:New (table).`);
}

function isRuleId(value: string): value is RuleId {
  return Object.hasOwn(RULES, value);
}

function usage(message: string): SafeMigrateError {
  return new SafeMigrateError("usage", message, null);
}
