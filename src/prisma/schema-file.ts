import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SafeMigrateError } from "../errors.ts";
import type { Provider } from "../types.ts";

/** A value of the schema `datasource` block: a literal, or `env("NAME")`. */
export type DatasourceValue = { kind: "literal"; value: string } | { kind: "env"; name: string };

export interface DatasourceBlock {
  provider: Provider;
  url: DatasourceValue | null;
  shadowDatabaseUrl: DatasourceValue | null;
}

const SCHEMA_EXTENSION: string = ".prisma";
const DATASOURCE_BLOCK: RegExp = /^\s*datasource\s+\w+\s*\{([\s\S]*?)^\s*\}/m;
const GENERATOR_BLOCK: RegExp = /^\s*generator\s+\w+\s*\{/m;
const ASSIGNMENT: RegExp = /^\s*(\w+)\s*=\s*(.+?)\s*$/;
const LITERAL: RegExp = /^"(.*)"$/;
const ENV_CALL: RegExp = /^env\(\s*"([^"]+)"\s*\)$/;
const LINE_COMMENT: RegExp = /\/\/.*$/;
const PROVIDERS: Record<string, Provider> = {
  postgresql: "postgresql",
  postgres: "postgresql",
  mysql: "mysql",
  sqlite: "sqlite",
};

/** Reads the `datasource` block of a schema file, or of the files of a multi-file schema folder. */
export function readDatasourceBlock(schemaPath: string): DatasourceBlock {
  const sources: string[] = schemaSources(schemaPath);
  const block: string | undefined = sources
    .map((source) => DATASOURCE_BLOCK.exec(source)?.[1])
    .find((body) => body !== undefined);
  if (block === undefined) {
    throw new SafeMigrateError("config", `No datasource block found in ${schemaPath}.`, null);
  }
  const fields: Map<string, string> = new Map();
  for (const line of block.split("\n")) {
    const match: RegExpExecArray | null = ASSIGNMENT.exec(line.replace(LINE_COMMENT, ""));
    if (match?.[1] !== undefined && match[2] !== undefined) {
      fields.set(match[1], match[2]);
    }
  }
  return {
    provider: parseProvider(fields.get("provider"), schemaPath),
    url: parseValue(fields.get("url")),
    shadowDatabaseUrl: parseValue(fields.get("shadowDatabaseUrl")),
  };
}

/** True when the schema declares a generator: `prisma generate` is pointless (and fails) without one. */
export function hasGeneratorBlock(schemaPath: string): boolean {
  return schemaSources(schemaPath).some((source) => GENERATOR_BLOCK.test(source));
}

function schemaSources(schemaPath: string): string[] {
  if (!statSync(schemaPath).isDirectory()) {
    return [readFileSync(schemaPath, "utf8")];
  }
  return readdirSync(schemaPath, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(SCHEMA_EXTENSION))
    .sort()
    .map((file) => readFileSync(join(schemaPath, file), "utf8"));
}

function parseProvider(raw: string | undefined, schemaPath: string): Provider {
  const value: DatasourceValue | null = parseValue(raw);
  if (value === null || value.kind !== "literal") {
    throw new SafeMigrateError("config", `The datasource block of ${schemaPath} has no provider.`, null);
  }
  const provider: Provider | undefined = PROVIDERS[value.value];
  if (provider === undefined) {
    throw new SafeMigrateError(
      "config",
      `The "${value.value}" provider is not supported: prisma-safe-migrate supports postgresql, mysql and sqlite.`,
      null,
    );
  }
  return provider;
}

function parseValue(raw: string | undefined): DatasourceValue | null {
  if (raw === undefined) {
    return null;
  }
  const literal: RegExpExecArray | null = LITERAL.exec(raw);
  if (literal?.[1] !== undefined) {
    return { kind: "literal", value: literal[1] };
  }
  const env: RegExpExecArray | null = ENV_CALL.exec(raw);
  if (env?.[1] !== undefined) {
    return { kind: "env", name: env[1] };
  }
  throw new SafeMigrateError("config", `Unsupported datasource value: ${raw}.`, null);
}
