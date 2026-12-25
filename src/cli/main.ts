#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyCommand } from "../commands/apply.ts";
import { checkCommand } from "../commands/check.ts";
import { createCommand } from "../commands/create.ts";
import { reviewCommand } from "../commands/review.ts";
import { SafeMigrateError } from "../errors.ts";
import { loadProject } from "../prisma/project.ts";
import { HELP, parseCli } from "./args.ts";
import { renderFailure, renderPlain, renderResult } from "./render.ts";
import type { ParsedCli, ParsedCommand, ProjectCommand } from "./args.ts";
import type { FailureReport, RenderedOutput } from "./render.ts";
import type { CommandEnvironment } from "../commands/shared.ts";
import type { CommandName, CommandResult, ProjectContext } from "../types.ts";

interface OwnPackageJson {
  name: string;
  version: string;
}

const PACKAGE_NAME: string = "prisma-safe-migrate";
const JSON_FLAG: string = "--json";
const COMMAND_NAMES: readonly CommandName[] = ["create", "apply", "check", "review"];

/**
 * The only try/catch of the tool: every error becomes an exit code and a message, and with --json a
 * single valid JSON document, whatever happened.
 */
async function run(argv: readonly string[]): Promise<RenderedOutput> {
  const json: boolean = argv.includes(JSON_FLAG);
  const commandName: CommandName | null = COMMAND_NAMES.find((name) => argv.includes(name)) ?? null;
  try {
    const cli: ParsedCli = parseCli(argv);
    return await execute(cli);
  } catch (error) {
    return renderFailure(commandName, failureReport(error), json);
  }
}

async function execute(cli: ParsedCli): Promise<RenderedOutput> {
  const command: ParsedCommand = cli.command;
  if (command.command === "help") {
    return renderPlain(HELP);
  }
  if (command.command === "version") {
    return renderPlain(`${ownVersion()}\n`);
  }
  const context: ProjectContext = await loadProject({
    projectDir: process.cwd(),
    schema: cli.schema,
    shadowDatabaseUrl: cli.shadowDatabaseUrl,
  });
  const environment: CommandEnvironment = { context, allowedHosts: cli.allowedHosts };
  const result: CommandResult = await runCommand(command, environment);
  return renderResult(command.command, result, cli.json);
}

function runCommand(command: ProjectCommand, environment: CommandEnvironment): Promise<CommandResult> {
  switch (command.command) {
    case "create":
      return createCommand(environment, command);
    case "apply":
      return applyCommand(environment);
    case "check":
      return checkCommand(environment);
    case "review":
      return reviewCommand(environment, command);
  }
}

function failureReport(error: unknown): FailureReport {
  if (error instanceof SafeMigrateError) {
    return { status: error.kind === "refused" ? "refused" : "error", message: error.message, details: error.details };
  }
  const message: string = error instanceof Error ? error.message : String(error);
  const stack: string | null = error instanceof Error && error.stack !== undefined ? error.stack : null;
  return { status: "error", message: `Internal error, please report it: ${message}`, details: stack };
}

/** Walks up from this file to the package's own package.json (works from src/ and from dist/). */
function ownVersion(): string {
  let dir: string = import.meta.dirname;
  while (dir !== dirname(dir)) {
    const candidate: string = join(dir, "package.json");
    if (existsSync(candidate)) {
      const packageJson: OwnPackageJson = JSON.parse(readFileSync(candidate, "utf8")) as OwnPackageJson;
      if (packageJson.name === PACKAGE_NAME) {
        return packageJson.version;
      }
    }
    dir = dirname(dir);
  }
  throw new Error("package.json of prisma-safe-migrate not found.");
}

const output: RenderedOutput = await run(process.argv.slice(2));
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.exitCode;
