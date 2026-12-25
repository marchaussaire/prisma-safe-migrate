import { SafeMigrateError } from "../errors.ts";
import type {
  ColumnDefinition,
  FindingTarget,
  Rename,
  RuleId,
  Structure,
  TableDefinition,
  UniqueKey,
} from "../types.ts";

export interface StructuralChange {
  rule: RuleId;
  target: FindingTarget;
}

/**
 * Compares the structure before and after a migration. Declared renames are applied to `before`
 * first, so a renamed table or column is compared under its new name.
 */
export function compareStructures(before: Structure, after: Structure, renames: readonly Rename[]): StructuralChange[] {
  const renamed: Structure = applyRenames(before, after, renames);
  const changes: StructuralChange[] = [];
  for (const [name, beforeTable] of renamed.tables) {
    const afterTable: TableDefinition | undefined = after.tables.get(name);
    if (afterTable === undefined) {
      changes.push({ rule: "drop-table", target: { kind: "table", table: name } });
      continue;
    }
    changes.push(...compareTables(beforeTable, afterTable));
  }
  changes.push(...compareEnums(renamed.enums, after.enums));
  changes.push(...newUniqueKeys(renamed, after));
  return changes;
}

function compareTables(before: TableDefinition, after: TableDefinition): StructuralChange[] {
  const changes: StructuralChange[] = [];
  const dropped: ColumnDefinition[] = [...before.columns.values()].filter((column) => !after.columns.has(column.name));
  const added: ColumnDefinition[] = [...after.columns.values()].filter((column) => !before.columns.has(column.name));
  for (const column of dropped) {
    changes.push({ rule: "drop-column", target: { kind: "column", table: before.name, column: column.name } });
    const sameType: ColumnDefinition | undefined = added.find((candidate) => candidate.type === column.type);
    if (sameType !== undefined) {
      changes.push({
        rule: "rename-suspected",
        target: { kind: "rename", table: before.name, from: column.name, to: sameType.name },
      });
    }
  }
  for (const column of added) {
    if (column.notNull && !column.hasDefault) {
      changes.push({ rule: "add-required-column", target: { kind: "column", table: after.name, column: column.name } });
    }
  }
  for (const beforeColumn of before.columns.values()) {
    const afterColumn: ColumnDefinition | undefined = after.columns.get(beforeColumn.name);
    if (afterColumn !== undefined) {
      changes.push(...compareColumns(after.name, beforeColumn, afterColumn));
    }
  }
  return changes;
}

function compareColumns(table: string, before: ColumnDefinition, after: ColumnDefinition): StructuralChange[] {
  const changes: StructuralChange[] = [];
  if (before.type !== after.type) {
    changes.push({
      rule: "alter-column-type",
      target: { kind: "column-change", table, column: before.name, before: before.type, after: after.type },
    });
  }
  if (before.enumValues !== null && after.enumValues !== null) {
    const afterValues: string[] = after.enumValues;
    const removed: string[] = before.enumValues.filter((value) => !afterValues.includes(value));
    if (removed.length > 0) {
      changes.push({ rule: "drop-enum-value", target: { kind: "enum", name: `${table}.${before.name}`, removed } });
    }
  }
  if (!before.notNull && after.notNull) {
    changes.push({ rule: "set-not-null", target: { kind: "column", table, column: before.name } });
  }
  return changes;
}

function compareEnums(before: Map<string, string[]>, after: Map<string, string[]>): StructuralChange[] {
  const changes: StructuralChange[] = [];
  for (const [name, values] of before) {
    const afterValues: string[] | undefined = after.get(name);
    if (afterValues === undefined) {
      continue;
    }
    const removed: string[] = values.filter((value) => !afterValues.includes(value));
    if (removed.length > 0) {
      changes.push({ rule: "drop-enum-value", target: { kind: "enum", name, removed } });
    }
  }
  return changes;
}

/** A unique key added on columns that already held data can fail on duplicates. */
function newUniqueKeys(before: Structure, after: Structure): StructuralChange[] {
  return after.uniqueKeys
    .filter((key) => !before.uniqueKeys.some((existing) => sameKey(existing, key)))
    .filter((key) => {
      const table: TableDefinition | undefined = before.tables.get(key.table);
      return table !== undefined && key.columns.every((column) => table.columns.has(column));
    })
    .map((key) => ({ rule: "add-unique", target: { kind: "unique", table: key.table, columns: key.columns } }));
}

function sameKey(a: UniqueKey, b: UniqueKey): boolean {
  return a.table === b.table && a.columns.length === b.columns.length && a.columns.every((c, i) => c === b.columns[i]);
}

/** Returns a copy of `before` with the declared renames applied; a rename that matches nothing is an error. */
function applyRenames(before: Structure, after: Structure, renames: readonly Rename[]): Structure {
  const tables: Map<string, TableDefinition> = new Map(
    [...before.tables].map(([name, table]) => [name, { name, columns: new Map(table.columns) }]),
  );
  let uniqueKeys: UniqueKey[] = before.uniqueKeys.map((key) => ({ table: key.table, columns: [...key.columns] }));
  // Table renames first: a column rename names its table by the new name.
  const ordered: Rename[] = [
    ...renames.filter((rename) => rename.kind === "table"),
    ...renames.filter((rename) => rename.kind === "column"),
  ];
  for (const rename of ordered) {
    if (rename.kind === "table") {
      const table: TableDefinition | undefined = tables.get(rename.from);
      if (table === undefined || !after.tables.has(rename.to) || after.tables.has(rename.from)) {
        throw unmatchedRename(`${rename.from}:${rename.to}`);
      }
      tables.delete(rename.from);
      tables.set(rename.to, { name: rename.to, columns: table.columns });
      uniqueKeys = uniqueKeys.map((key) => (key.table === rename.from ? { ...key, table: rename.to } : key));
      continue;
    }
    const table: TableDefinition | undefined = tables.get(rename.table);
    const column: ColumnDefinition | undefined = table?.columns.get(rename.from);
    const afterTable: TableDefinition | undefined = after.tables.get(rename.table);
    if (
      table === undefined ||
      column === undefined ||
      afterTable === undefined ||
      !afterTable.columns.has(rename.to) ||
      afterTable.columns.has(rename.from)
    ) {
      throw unmatchedRename(`${rename.table}.${rename.from}:${rename.to}`);
    }
    table.columns.delete(rename.from);
    table.columns.set(rename.to, { ...column, name: rename.to });
    uniqueKeys = uniqueKeys.map((key) =>
      key.table === rename.table
        ? { ...key, columns: key.columns.map((name) => (name === rename.from ? rename.to : name)) }
        : key,
    );
  }
  return { tables, enums: before.enums, uniqueKeys };
}

function unmatchedRename(rename: string): SafeMigrateError {
  return new SafeMigrateError(
    "usage",
    `--rename ${rename} does not match the migration: the old name must disappear and the new one appear.`,
    null,
  );
}
