import type { Provider, Rename } from "../types.ts";

const HEADER: string = "-- Renames declared with --rename";

/**
 * SQL renaming the declared tables and columns, placed at the top of the migration. Prisma then diffs
 * from the renamed state, so it only adds what remains (type changes, constraint names): no surgery on
 * Prisma's SQL, and the same approach for every provider. Table renames come first, column renames name
 * their table by its new name.
 */
export function renameSql(provider: Provider, renames: readonly Rename[]): string {
  const quote = (identifier: string): string => quoteIdentifier(provider, identifier);
  const tables: string[] = renames
    .filter((rename) => rename.kind === "table")
    .map((rename) => `ALTER TABLE ${quote(rename.from)} RENAME TO ${quote(rename.to)};`);
  const columns: string[] = renames
    .filter((rename) => rename.kind === "column")
    .map((rename) => `ALTER TABLE ${quote(rename.table)} RENAME COLUMN ${quote(rename.from)} TO ${quote(rename.to)};`);
  return [HEADER, ...tables, ...columns].join("\n") + "\n";
}

function quoteIdentifier(provider: Provider, identifier: string): string {
  switch (provider) {
    case "mysql":
      return `\`${identifier.replaceAll("`", "``")}\``;
    case "postgresql":
    case "sqlite":
      return `"${identifier.replaceAll('"', '""')}"`;
  }
}
