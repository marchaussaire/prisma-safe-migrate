import { SafeMigrateError } from "../errors.ts";
import { compareStructures } from "./compare.ts";
import { findDataStatements } from "./data-statements.ts";
import { allowTarget, RULES } from "./rules.ts";
import type { StructuralChange } from "./compare.ts";
import type { Allowance, Finding, Rename, Structure } from "../types.ts";

export interface MigrationAnalysisInput {
  before: Structure;
  after: Structure;
  /** SQL of the migration, scanned for data statements. */
  sql: string;
  renames: readonly Rename[];
  allowances: readonly Allowance[];
}

/** Findings of a migration, each acknowledged or not by the given allowances. */
export function analyzeMigration(input: MigrationAnalysisInput): Finding[] {
  const changes: StructuralChange[] = [
    ...compareStructures(input.before, input.after, input.renames),
    ...findDataStatements(input.sql),
  ];
  return changes.map((change) => ({
    rule: change.rule,
    severity: RULES[change.rule].severity,
    target: change.target,
    message: RULES[change.rule].describe(change.target),
    acknowledged: input.allowances.some(
      (allowance) => allowance.rule === change.rule && allowance.target === allowTarget(change.target),
    ),
  }));
}

export function blockingFindings(findings: readonly Finding[]): Finding[] {
  return findings.filter((finding) => finding.severity === "data-loss" && !finding.acknowledged);
}

/**
 * Every `--allow` must match a data-loss finding: an allowance that matches nothing is a typo, and
 * allowing a warning makes no sense.
 */
export function assertAllowancesMatch(allowances: readonly Allowance[], findings: readonly Finding[]): void {
  for (const allowance of allowances) {
    assertAllowanceMatches(allowance, findings);
  }
}

function assertAllowanceMatches(allowance: Allowance, findings: readonly Finding[]): void {
  if (RULES[allowance.rule].severity !== "data-loss") {
    throw new SafeMigrateError(
      "usage",
      `--allow ${allowance.rule}:${allowance.target}: ${allowance.rule} is a warning and never blocks, nothing to allow.`,
      null,
    );
  }
  const matched: boolean = findings.some(
    (finding) => finding.rule === allowance.rule && allowTarget(finding.target) === allowance.target,
  );
  if (!matched) {
    throw new SafeMigrateError(
      "usage",
      `--allow ${allowance.rule}:${allowance.target} matches no change of this migration.`,
      null,
    );
  }
}
