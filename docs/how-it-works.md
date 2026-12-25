# How it works

> **Status: pre-release.** This document describes the implemented behavior.

## Principles

- **Delegate to Prisma, never reimplement it.** Every database operation goes through the Prisma CLI installed in the project. prisma-safe-migrate orchestrates, reads and verifies.
- **A closed list of Prisma commands.** Only `migrate diff`, `migrate deploy`, `generate` and `version` are ever called. Never `migrate dev`, `migrate reset`, `db push`, `db execute`, `--accept-data-loss` or `--force-reset`. The test suite enforces this list.
- **Nothing is written until everything passed.** A blocked, failed or unverified migration leaves the repository and the databases untouched.
- **No hidden defaults.** Paths and URLs come from the Prisma configuration or from explicit options. When something is missing, the tool stops and says what to provide.
- **Never trust silence.** Prisma's SQL output is always read from a file passed with `-o`; a missing file is an error, never "nothing to migrate" (see [compatibility.md](compatibility.md)).

## `create <name>`

- **Resolve the project.** Prisma version, provider, schema path, migrations folder, database URL and shadow database URL, read the way Prisma reads them: `prisma.config.ts` through Prisma's own config loader, `package.json` (`prisma.schema`, Prisma 6), the `datasource` block of the schema and `.env` (Prisma 6), and Prisma's default schema locations (`prisma/schema.prisma`, `schema.prisma`, `prisma/schema/`) when nothing is configured.
- **Guard the databases.** The shadow database URL must differ from the main one, and both hosts must be local (`localhost`, loopback, Unix socket, SQLite file) or allowed with `--allow-host`. Prisma resets the shadow database at each diff, so pointing it at a real database would be destructive.
- **Generate.** `prisma migrate diff` from the migrations folder to the schema, with `--script`. Prisma replays the history on the shadow database and computes the SQL. The local database is not involved, so drift cannot leak into the migration.
- **Nothing to migrate?** Exit `0`, nothing written.
- **Apply the declared renames** (`--rename`), see below.
- **Verify.** The candidate migration is placed in a temporary copy of the migrations folder, then `prisma migrate diff --exit-code` compares that copy to the schema. It must report no difference, otherwise exit `6`.
- **Analyze** the structure before and after the candidate migration (see below). Any `data-loss` finding not acknowledged with `--allow` → exit `2`, with the exact options to re-run.
- **Write** `<migrations>/<timestamp>_<name>/migration.sql`, and `migration_lock.toml` on the very first migration. A header comment records the acknowledged findings.
- **With `--apply`**, continue with `apply`.

### Migration names and timestamps

- Names must be `snake_case` (`add_full_name`). An invalid name is refused with a suggestion, never silently rewritten.
- The timestamp is the current UTC time, as Prisma does. If the latest existing migration sorts after it (clock skew, teammate in another time zone), the new timestamp is pushed just after the latest one: Prisma applies migrations in folder name order, and the new migration must come last.

## `apply`

- Guard the database host.
- `prisma migrate deploy` applies the pending migrations. A migration recorded as failed makes Prisma stop with its own message, which is passed through.
- Drift check: `prisma migrate diff --exit-code` from the migrations folder to the local database. Any difference means the database was modified outside migrations (`db push`, manual SQL) → exit `3`, with the differing SQL. Nothing is reset: deciding what to keep is the user's call.
- `prisma generate`.

## `check`

`prisma migrate diff --exit-code` from the migrations folder to the schema. A difference → exit `4`, with the SQL a migration would need. Meant for CI, where it catches a schema change pushed without its migration.

## `review <file...>`

Analyzes existing migrations, typically the ones added by a pull request. For each file, the structure produced by the history up to the previous migration is compared with the structure produced once this migration is included, and the SQL is scanned for data statements. Fails on unacknowledged data loss.

## The analyzer

The same schema change produces very different SQL depending on the provider: a column rename is a `DROP COLUMN` + `ADD COLUMN` on PostgreSQL and MySQL, but on SQLite the dropped column is never even named (the table is rebuilt and the old column is just not copied). Parsing migration statements would mean chasing every variant. The analyzer compares structures instead:

- **Before:** `prisma migrate diff --from-empty --to-migrations <history> --script` gives the canonical DDL of the state the history produces.
- **After:** the same command on the temporary history that includes the candidate migration.
- Both documents come from the same Prisma introspection, in the same format. The analyzer parses only `CREATE TABLE`, `CREATE TYPE … AS ENUM` and `CREATE UNIQUE INDEX` / unique constraints, and compares table by table, column by column:
  - table present before, absent after → `drop-table`;
  - column present before, absent after, in a table that still exists → `drop-column`;
  - same column, different type → `alter-column-type`;
  - enum (PostgreSQL type or MySQL inline `ENUM(…)`) losing values → `drop-enum-value`;
  - existing column becoming `NOT NULL` → `set-not-null`;
  - new `NOT NULL` column without default in an existing table → `add-required-column`;
  - new unique index or constraint on an existing table → `add-unique`;
  - a dropped and an added column in the same table → `rename-suspected`.
- The migration SQL itself is only scanned for data statements (`DELETE`, `TRUNCATE`, `UPDATE`) outside strings and comments → `delete-statement` (`DELETE`, `TRUNCATE`) or `update-statement` (`UPDATE`). Prisma never generates them; they come from hand edits.
- Declared renames are applied to the "before" structure first, so a renamed column is compared with its new name and is not reported as dropped.

## Renames

Prisma does not detect renames: renaming a column produces a drop and an add. With `--rename User.name:fullName`, prisma-safe-migrate does not edit Prisma's SQL. It does this instead:

- It writes the renames first: `ALTER TABLE "User" RENAME COLUMN "name" TO "fullName";` (`ALTER TABLE … RENAME TO …` for a table), quoted for the provider. PostgreSQL, MySQL 8+, MariaDB 10.5.2+ and SQLite 3.25+ all support it.
- It asks Prisma for the SQL still needed from that renamed state, for example a type change or the constraint and index names that derive from a renamed table, and appends it.
- The whole migration then goes through verification and analysis like any other. A type change still blocks.

The same approach works for every provider, including SQLite table redefinitions, because Prisma itself computes what remains. A `--rename` whose old name does not disappear or whose new name does not appear is an error: a typo must not go unnoticed. Table renames are applied before column renames, so a column rename names its table by the new name.

## JSON output

With `--json`, stdout contains a single JSON document and nothing else, whatever happens, errors included.

```json
{
  "schemaVersion": 1,
  "command": "create",
  "status": "blocked",
  "exitCode": 2,
  "prisma": { "version": "6.19.3", "provider": "postgresql" },
  "migration": null,
  "applied": false,
  "findings": [
    {
      "rule": "drop-column",
      "severity": "data-loss",
      "target": { "kind": "column", "table": "User", "column": "name" },
      "message": "column User.name is dropped",
      "acknowledged": false,
      "allowTarget": "User.name"
    }
  ],
  "sql": null,
  "next": [
    "npx prisma-safe-migrate create add_full_name --rename User.name:fullName",
    "npx prisma-safe-migrate create add_full_name --allow drop-column:User.name"
  ],
  "error": null
}
```

- `status` is one of `created`, `applied`, `nothing-to-do`, `in-sync`, `reviewed`, `blocked`, `drift`, `out-of-sync`, `verification-failed`, `refused`, `error`.
- `sql` carries the differences for `drift`, `out-of-sync` and `verification-failed`.
- `error` carries `message` and Prisma's raw output (`details`) for `refused` and `error`.
- `allowTarget` is the exact `<target>` to pass to `--allow <rule>:<target>`.
- `schemaVersion` changes only on breaking changes to this format.
