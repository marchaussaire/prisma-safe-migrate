import type { FindingTarget, RuleId, Severity } from "../types.ts";

export interface RuleDefinition {
  severity: Severity;
  /** One-line description of a finding, for humans and agents. */
  describe(target: FindingTarget): string;
}

/** Single table of the analysis rules, used by the analyzer, the renderer, the docs and the tests. */
export const RULES: Record<RuleId, RuleDefinition> = {
  "drop-table": {
    severity: "data-loss",
    describe: (target) => `table ${allowTarget(target)} is dropped`,
  },
  "drop-column": {
    severity: "data-loss",
    describe: (target) => `column ${allowTarget(target)} is dropped`,
  },
  "alter-column-type": {
    severity: "data-loss",
    describe: (target) =>
      target.kind === "column-change"
        ? `column ${target.table}.${target.column} changes type (${target.before} → ${target.after})`
        : `column ${allowTarget(target)} changes type`,
  },
  "drop-enum-value": {
    severity: "data-loss",
    describe: (target) =>
      target.kind === "enum"
        ? `enum ${target.name} loses ${target.removed.join(", ")}`
        : `enum ${allowTarget(target)} loses values`,
  },
  "delete-statement": {
    severity: "data-loss",
    describe: (target) => `rows of ${allowTarget(target)} are deleted`,
  },
  "set-not-null": {
    severity: "warning",
    describe: (target) => `column ${allowTarget(target)} becomes NOT NULL: fails if it contains nulls`,
  },
  "add-required-column": {
    severity: "warning",
    describe: (target) => `required column ${allowTarget(target)} has no default: fails if the table has rows`,
  },
  "add-unique": {
    severity: "warning",
    describe: (target) => `unique key on ${allowTarget(target)}: fails if values are duplicated`,
  },
  "rename-suspected": {
    severity: "warning",
    describe: (target) =>
      target.kind === "rename"
        ? `${target.table}.${target.from} dropped and ${target.table}.${target.to} added: a rename? ` +
          `Use --rename ${target.table}.${target.from}:${target.to}`
        : "a column may be renamed",
  },
  "update-statement": {
    severity: "warning",
    describe: (target) => `rows of ${allowTarget(target)} are updated`,
  },
};

/** The `<target>` of `--allow <rule>:<target>` matching a finding. */
export function allowTarget(target: FindingTarget): string {
  switch (target.kind) {
    case "table":
    case "statement":
      return target.table;
    case "column":
    case "column-change":
      return `${target.table}.${target.column}`;
    case "enum":
      return target.name;
    case "unique":
      return `${target.table}(${target.columns.join(", ")})`;
    case "rename":
      return `${target.table}.${target.from}`;
  }
}
