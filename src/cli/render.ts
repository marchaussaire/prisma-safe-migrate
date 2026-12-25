import { relative } from "node:path";
import { styleText } from "node:util";
import { allowTarget } from "../analysis/rules.ts";
import { EXIT_CODES } from "./exit-codes.ts";
import type { CommandName, CommandResult, CommandStatus, Finding, PrismaInfo, WrittenMigration } from "../types.ts";

export interface RenderedOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface FailureReport {
  status: "refused" | "error";
  message: string;
  details: string | null;
}

/** The JSON document printed with --json. `schemaVersion` changes only on breaking changes. */
interface JsonOutput {
  schemaVersion: 1;
  command: CommandName | null;
  status: CommandStatus;
  exitCode: number;
  prisma: PrismaInfo | null;
  migration: WrittenMigration | null;
  applied: boolean;
  findings: JsonFinding[];
  sql: string | null;
  next: string[];
  error: JsonError | null;
}

interface JsonFinding extends Finding {
  allowTarget: string;
}

interface JsonError {
  message: string;
  details: string | null;
}

type Color = "green" | "red" | "yellow" | "dim" | "bold";

const SCHEMA_VERSION = 1 as const;
const INDENT: string = "  ";

export function renderResult(command: CommandName, result: CommandResult, json: boolean): RenderedOutput {
  const exitCode: number = EXIT_CODES[result.status];
  if (json) {
    return { stdout: toJson(resultJson(command, result, exitCode)), stderr: "", exitCode };
  }
  return { stdout: resultText(result), stderr: "", exitCode };
}

export function renderFailure(command: CommandName | null, failure: FailureReport, json: boolean): RenderedOutput {
  const exitCode: number = EXIT_CODES[failure.status];
  if (json) {
    const output: JsonOutput = {
      ...emptyJson(command, failure.status, exitCode),
      error: { message: failure.message, details: failure.details },
    };
    return { stdout: toJson(output), stderr: "", exitCode };
  }
  const title: string = failure.status === "refused" ? "Refused" : "Error";
  const details: string = failure.details === null || failure.details === "" ? "" : `\n${indent(failure.details)}\n`;
  return { stdout: "", stderr: `${paint("red", `✖ ${title}:`)} ${failure.message}\n${details}`, exitCode };
}

export function renderPlain(text: string): RenderedOutput {
  return { stdout: text, stderr: "", exitCode: 0 };
}

function resultJson(command: CommandName, result: CommandResult, exitCode: number): JsonOutput {
  const output: JsonOutput = { ...emptyJson(command, result.status, exitCode), prisma: result.prisma };
  switch (result.status) {
    case "created":
      return {
        ...output,
        migration: result.migration,
        applied: result.applied,
        findings: jsonFindings(result.findings),
      };
    case "applied":
      return { ...output, applied: true };
    case "nothing-to-do":
    case "in-sync":
      return output;
    case "reviewed":
      return { ...output, findings: jsonFindings(result.findings) };
    case "blocked":
      return { ...output, findings: jsonFindings(result.findings), next: result.next };
    case "drift":
    case "out-of-sync":
    case "verification-failed":
      return { ...output, sql: result.sql };
  }
}

function emptyJson(command: CommandName | null, status: CommandStatus, exitCode: number): JsonOutput {
  return {
    schemaVersion: SCHEMA_VERSION,
    command,
    status,
    exitCode,
    prisma: null,
    migration: null,
    applied: false,
    findings: [],
    sql: null,
    next: [],
    error: null,
  };
}

function jsonFindings(findings: readonly Finding[]): JsonFinding[] {
  return findings.map((finding) => ({ ...finding, allowTarget: allowTarget(finding.target) }));
}

function resultText(result: CommandResult): string {
  switch (result.status) {
    case "created":
      return lines(
        `${paint("green", "✔")} ${relative(process.cwd(), result.migration.directory)}/migration.sql`,
        indent(result.migration.sql.trim()),
        findingsText(result.findings),
        paint("dim", "verified: migration history + this migration = schema"),
        result.applied ? `${paint("green", "✔")} applied to the local database` : "",
      );
    case "applied":
      return lines(`${paint("green", "✔")} Migrations applied; the local database matches the migration history.`);
    case "nothing-to-do":
      return lines(`${paint("green", "✔")} Nothing to migrate: the schema matches the migration history.`);
    case "in-sync":
      return lines(`${paint("green", "✔")} The schema matches the migration history.`);
    case "reviewed":
      return lines(`${paint("green", "✔")} No unacknowledged data loss.`, findingsText(result.findings));
    case "blocked":
      return lines(
        `${paint("red", "✖ Blocked:")} this migration loses data. Nothing was written.`,
        findingsText(result.findings),
        ...result.next.map((command) => `${INDENT}${paint("bold", command)}`),
      );
    case "drift":
      return lines(
        `${paint("red", "✖ Drift:")} the local database differs from the migration history (changed outside ` +
          "migrations, e.g. db push or manual SQL). Nothing was reset. Differences:",
        indent(result.sql.trim()),
      );
    case "out-of-sync":
      return lines(
        `${paint("red", "✖ Out of sync:")} the schema has changes no migration covers. A migration would need:`,
        indent(result.sql.trim()),
        `${INDENT}${paint("bold", "npx prisma-safe-migrate create <name>")}`,
      );
    case "verification-failed":
      return lines(
        `${paint("red", "✖ Verification failed:")} the migration history plus this migration does not ` +
          "produce the schema. Nothing was written. Remaining differences:",
        indent(result.sql.trim()),
      );
  }
}

function findingsText(findings: readonly Finding[]): string {
  return findings
    .map((finding) => {
      const color: Color = finding.severity === "data-loss" ? "red" : "yellow";
      const state: string = finding.acknowledged ? paint("dim", " (acknowledged)") : "";
      return `${INDENT}${paint(color, finding.severity.padEnd(9))}  ${finding.rule.padEnd(19)}  ${finding.message}${state}`;
    })
    .join("\n");
}

function lines(...parts: string[]): string {
  return `${parts.filter((part) => part !== "").join("\n")}\n`;
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `${INDENT}${line}`)
    .join("\n");
}

/** Colors only on an interactive terminal without NO_COLOR (decided here: Node 20 has no stream check). */
function paint(color: Color, text: string): string {
  const colors: boolean = process.stdout.isTTY && process.env.NO_COLOR === undefined;
  return colors ? styleText(color, text) : text;
}

function toJson(output: JsonOutput): string {
  return `${JSON.stringify(output, null, 2)}\n`;
}
