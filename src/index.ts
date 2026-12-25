/** Programmatic API: the analyzer, usable without the CLI. */
export { analyzeMigration, blockingFindings } from "./analysis/analyze.ts";
export { parseDdl } from "./analysis/ddl.ts";
export { RULES } from "./analysis/rules.ts";
export type { MigrationAnalysisInput } from "./analysis/analyze.ts";
export type {
  Allowance,
  ColumnDefinition,
  Finding,
  FindingTarget,
  Rename,
  RuleId,
  Severity,
  Structure,
  TableDefinition,
  UniqueKey,
} from "./types.ts";
