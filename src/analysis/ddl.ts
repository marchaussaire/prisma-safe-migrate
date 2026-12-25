import { splitStatements, splitTopLevel } from "./tokenize.ts";
import type { ColumnDefinition, Structure, TableDefinition, UniqueKey } from "../types.ts";

const DEFAULT_SCHEMA_PREFIX: string = "public.";
const CREATE_TABLE: RegExp =
  /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[`"][^`"]+[`"]|\w+)(?:\.(?:[`"][^`"]+[`"]|\w+))?)\s*\(([\s\S]*)\)[^)]*$/i;
const CREATE_ENUM: RegExp = /^CREATE\s+TYPE\s+((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)\s+AS\s+ENUM\s*\(([\s\S]*)\)$/i;
const CREATE_UNIQUE_INDEX: RegExp =
  /^CREATE\s+UNIQUE\s+INDEX\s+\S+\s+ON\s+((?:[`"][^`"]+[`"]|\w+)(?:\.(?:[`"][^`"]+[`"]|\w+))?)\s*\(([\s\S]*)\)/i;
const ADD_UNIQUE_CONSTRAINT: RegExp =
  /^ALTER\s+TABLE\s+((?:[`"][^`"]+[`"]|\w+)(?:\.(?:[`"][^`"]+[`"]|\w+))?)\s+ADD\s+CONSTRAINT\s+\S+\s+UNIQUE\s*\(([\s\S]*)\)/i;
const TABLE_CONSTRAINT: RegExp = /^(CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|KEY|INDEX|FULLTEXT|SPATIAL|CHECK)\b/i;
const INLINE_UNIQUE: RegExp =
  /^(?:CONSTRAINT\s+\S+\s+)?UNIQUE(?:\s+(?:INDEX|KEY))?\s*(?:[`"][^`"]+[`"]|\w+)?\s*\(([\s\S]*)\)/i;
const COLUMN: RegExp = /^([`"][^`"]+[`"]|\w+)\s+([\s\S]+)$/;
const TYPE_END: RegExp =
  /\s(?:NOT\s+NULL|NULL|DEFAULT|PRIMARY|REFERENCES|UNIQUE|AUTO_INCREMENT|AUTOINCREMENT|COLLATE|CHARACTER\s+SET|GENERATED|CHECK|CONSTRAINT|ON\s+UPDATE|COMMENT)\b/i;
const NOT_NULL: RegExp = /\bNOT\s+NULL\b/i;
const PRIMARY_KEY: RegExp = /\bPRIMARY\s+KEY\b/i;
const GETS_A_VALUE: RegExp = /\b(?:DEFAULT|AUTO_INCREMENT|AUTOINCREMENT|GENERATED)\b/i;
const SERIAL_TYPE: RegExp = /^(?:SMALL|BIG)?SERIAL$/;
const INLINE_ENUM: RegExp = /^ENUM\s*\(([\s\S]*)\)$/i;
const SORT_ORDER: RegExp = /\s+(?:ASC|DESC)$/i;
const QUOTED_TYPE: RegExp = /^"/;

/**
 * Parses the canonical DDL Prisma renders for a migration history (`migrate diff --from-empty
 * --to-migrations … --script`). Only tables, columns, enums and unique keys matter: everything else
 * (foreign keys, plain indexes, schemas) is ignored.
 */
export function parseDdl(sql: string): Structure {
  const structure: Structure = { tables: new Map(), enums: new Map(), uniqueKeys: [] };
  for (const statement of splitStatements(sql)) {
    const table: RegExpExecArray | null = CREATE_TABLE.exec(statement);
    if (table?.[1] !== undefined && table[2] !== undefined) {
      parseTable(structure, normalizeName(table[1]), table[2]);
      continue;
    }
    const enumType: RegExpExecArray | null = CREATE_ENUM.exec(statement);
    if (enumType?.[1] !== undefined && enumType[2] !== undefined) {
      structure.enums.set(normalizeName(enumType[1]), parseValueList(enumType[2]));
      continue;
    }
    const unique: RegExpExecArray | null = CREATE_UNIQUE_INDEX.exec(statement) ?? ADD_UNIQUE_CONSTRAINT.exec(statement);
    if (unique?.[1] !== undefined && unique[2] !== undefined) {
      structure.uniqueKeys.push(uniqueKey(normalizeName(unique[1]), unique[2]));
    }
  }
  return structure;
}

/** Removes quotes and the default PostgreSQL schema: `"public"."User"` → `User`. */
export function normalizeName(raw: string): string {
  const name: string = splitTopLevel(raw.trim(), ".")
    .map((part) => unquote(part))
    .join(".");
  return name.startsWith(DEFAULT_SCHEMA_PREFIX) ? name.slice(DEFAULT_SCHEMA_PREFIX.length) : name;
}

function parseTable(structure: Structure, name: string, body: string): void {
  const table: TableDefinition = { name, columns: new Map() };
  for (const item of splitTopLevel(body, ",")) {
    const unique: RegExpExecArray | null = INLINE_UNIQUE.exec(item);
    if (unique?.[1] !== undefined) {
      structure.uniqueKeys.push(uniqueKey(name, unique[1]));
      continue;
    }
    if (TABLE_CONSTRAINT.test(item)) {
      continue;
    }
    const column: ColumnDefinition | null = parseColumn(item);
    if (column !== null) {
      table.columns.set(column.name, column);
    }
  }
  structure.tables.set(name, table);
}

function parseColumn(item: string): ColumnDefinition | null {
  const match: RegExpExecArray | null = COLUMN.exec(item);
  if (match?.[1] === undefined || match[2] === undefined) {
    return null;
  }
  const definition: string = match[2];
  const typeEnd: number = topLevelSearch(definition, TYPE_END);
  const type: string = (typeEnd === -1 ? definition : definition.slice(0, typeEnd)).trim();
  // A quoted type is a user-defined one (PostgreSQL enum): keep its name, like table names.
  const normalizedType: string = QUOTED_TYPE.test(type) ? normalizeName(type) : type.replace(/\s+/g, " ").toUpperCase();
  const inlineEnum: RegExpExecArray | null = INLINE_ENUM.exec(type);
  const constraints: string = typeEnd === -1 ? "" : withoutStrings(definition.slice(typeEnd));
  return {
    name: unquote(match[1]),
    type: inlineEnum === null ? normalizedType : "ENUM",
    notNull: NOT_NULL.test(constraints) || PRIMARY_KEY.test(constraints),
    hasDefault: GETS_A_VALUE.test(constraints) || SERIAL_TYPE.test(normalizedType),
    enumValues: inlineEnum?.[1] === undefined ? null : parseValueList(inlineEnum[1]),
  };
}

/** Index of the first match of `pattern` outside parentheses and quotes, or -1. */
function topLevelSearch(text: string, pattern: RegExp): number {
  const masked: string = maskNested(text);
  const match: RegExpExecArray | null = pattern.exec(masked);
  return match === null ? -1 : match.index;
}

/** Replaces the content of parentheses and quotes by spaces, keeping positions. */
function maskNested(text: string): string {
  let depth: number = 0;
  let quote: string | null = null;
  let masked: string = "";
  for (const char of text) {
    if (quote !== null) {
      masked += char === quote ? char : " ";
      if (char === quote) {
        quote = null;
      }
    } else if (char === "'" || char === '"' || char === "`") {
      quote = char;
      masked += char;
    } else if (char === "(") {
      depth += 1;
      masked += char;
    } else if (char === ")") {
      depth -= 1;
      masked += char;
    } else {
      masked += depth > 0 ? " " : char;
    }
  }
  return masked;
}

function withoutStrings(text: string): string {
  return text.replace(/'(?:[^']|'')*'/g, "''");
}

function uniqueKey(table: string, columnList: string): UniqueKey {
  return { table, columns: splitTopLevel(columnList, ",").map((column) => unquote(column.replace(SORT_ORDER, ""))) };
}

function parseValueList(list: string): string[] {
  return splitTopLevel(list, ",").map((value) => value.trim().replace(/^'|'$/g, "").replace(/''/g, "'"));
}

function unquote(identifier: string): string {
  const trimmed: string = identifier.trim();
  const first: string = trimmed.charAt(0);
  if ((first === '"' || first === "`") && trimmed.endsWith(first)) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}
