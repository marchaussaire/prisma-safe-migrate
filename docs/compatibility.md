# Prisma compatibility notes

Observed behavior of the Prisma CLI that prisma-safe-migrate relies on, verified against real Prisma releases (6.19, 7.10) with PostgreSQL 17, MySQL 8.4 and SQLite. Contributors: re-check this page when adding support for a new Prisma version.

## `migrate diff` options

| Intent                          | Prisma 6                                                                                                                                                          | Prisma 7                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| From / to the migration history | `--from-migrations <dir>` / `--to-migrations <dir>`                                                                                                               | same                                                                                                                           |
| From / to a schema              | `--from-schema-datamodel <path>` / `--to-schema-datamodel <path>`                                                                                                 | `--from-schema <path>` / `--to-schema <path>`                                                                                  |
| From / to a live database       | `--from-url <url>` / `--to-url <url>` (also `--*-schema-datasource`)                                                                                              | `--from-config-datasource` / `--to-config-datasource` (URL read from `prisma.config.ts`)                                       |
| Empty side                      | `--from-empty` / `--to-empty`                                                                                                                                     | same                                                                                                                           |
| Shadow database                 | `--shadow-database-url <url>`, **mandatory** with `--*-migrations` on PostgreSQL / MySQL; `shadowDatabaseUrl` in `schema.prisma` is **ignored** by `migrate diff` | `datasource.shadowDatabaseUrl` in `prisma.config.ts`, **mandatory** with `--*-migrations` on PostgreSQL / MySQL; no CLI option |
| SQL output                      | `--script`, `-o <file>`                                                                                                                                           | same                                                                                                                           |
| Diff signal                     | `--exit-code`: `0` empty, `1` error, `2` differences                                                                                                              | same                                                                                                                           |
| Config file                     | `--config <path>`                                                                                                                                                 | same                                                                                                                           |

- Schema paths may point to a folder (multi-file schema) in both versions.
- SQLite needs no shadow database.
- On PostgreSQL / MySQL, the shadow database given by URL must already exist (`P1003` otherwise). Prisma resets it.
- `migration_lock.toml` must exist in the migrations folder, otherwise `--from-migrations` fails ("Could not determine the connector").
- An empty diff renders as `-- This is an empty migration.`

## Traps

- **Prisma 7 without a config file exits `0` and writes nothing**, even with `--exit-code` and `-o`. A wrapper reading that as "nothing to migrate" would be wrong. prisma-safe-migrate always passes `--config` to Prisma 7 and treats a missing `-o` output file as an error.
- Prisma 7 prints `Loaded Prisma config from …` on stderr; Prisma 6 may print an update notice box on stdout during `migrate deploy`. Output that matters is always read from the `-o` file, never from stdout. `PRISMA_HIDE_UPDATE_MESSAGE=1` is set for every call.
- `migrate status` exits `1` when migrations are pending, which is not an error. prisma-safe-migrate does not use it: `migrate deploy` reports failed migrations itself.
- Prisma 7 rejects `url` in the schema `datasource` block: connection URLs live in `prisma.config.ts`.

## Generated SQL

What a single schema change becomes depends on the provider, which is why the analyzer compares structures instead of parsing migration statements:

| Change               | PostgreSQL                                                                           | MySQL                        | SQLite                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------ | ---------------------------- | --------------------------------------------------------------------------------------- |
| Rename a column      | `DROP COLUMN` + `ADD COLUMN`                                                         | `DROP COLUMN` + `ADD COLUMN` | Table redefinition: the old column is simply absent from `INSERT … SELECT`, never named |
| Change a column type | `DROP COLUMN` + `ADD COLUMN` with the same name                                      | `MODIFY`                     | Table redefinition                                                                      |
| Remove an enum value | New type, `ALTER COLUMN … TYPE … USING`, old type dropped, inside `BEGIN` / `COMMIT` | `MODIFY … ENUM(…)`           | Not applicable (no enums)                                                               |
| Identifiers          | Sometimes schema-qualified (`"public"."User"`), sometimes not, in the same script    | Backticks                    | Double quotes                                                                           |

## Canonical structure

`migrate diff --from-empty --to-migrations <dir> --script` returns the full DDL (`CREATE TABLE`, `CREATE TYPE`, `CREATE INDEX`, foreign keys) of the state the migration history produces, introspected from the shadow database. Running it on the history before and after a candidate migration yields two DDL documents in the same canonical format, which the analyzer compares table by table and column by column.
