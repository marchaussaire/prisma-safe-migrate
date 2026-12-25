# prisma-safe-migrate

[![CI](https://github.com/marchaussaire/prisma-safe-migrate/actions/workflows/ci.yml/badge.svg)](https://github.com/marchaussaire/prisma-safe-migrate/actions/workflows/ci.yml)

Create Prisma migrations without a TTY, and without ever losing data by accident.

> **Status: pre-release.** Tested end to end on Prisma 6 and 7 with PostgreSQL, MySQL and SQLite; not published on npm yet.

## The problem

`prisma migrate dev` is the command you run after editing `schema.prisma`. It diffs your schema against the migration history, writes the SQL, applies it and regenerates the client.

It is built for a human sitting at a terminal: it may ask for a migration name, ask you to confirm a data loss, or offer to **reset the whole database** when it detects drift. Without an interactive terminal (a CI job, a Docker build, a Node script, an AI coding agent such as Claude Code, Cursor or Codex) it stops:

```
Prisma Migrate has detected that the environment is non-interactive, which is not supported.
```

There is no flag to bypass it ([prisma/orm#7113](https://github.com/prisma/orm/issues/7113) asks for one). So scripts and agents fall back on worse options:

- **`prisma db push`**: changes the database but writes no migration. Your local and production histories silently diverge.
- **`prisma migrate reset --force`**: wipes the database to "unblock" the situation. Prisma had to add guardrails against AI agents doing exactly this, which tells you how often it happens.
- **The manual dance**: `prisma migrate diff --script`, paste the output into a timestamped folder, `prisma migrate deploy`, `prisma generate`. It works, but nobody reads the SQL.

And the SQL deserves to be read. Rename a column from `name` to `fullName`: Prisma does not detect renames, it generates

```sql
ALTER TABLE "User" DROP COLUMN "name",
ADD COLUMN "fullName" TEXT;
```

Applied as is, every user's name is gone.

## What prisma-safe-migrate does

One non-interactive command that performs the manual dance correctly, and refuses to lose data unless you say so explicitly.

```
npx prisma-safe-migrate create add_full_name
```

- **Never prompts.** Same behavior in a terminal, in CI and inside an agent.
- **Never resets, never pushes.** It only calls `migrate diff`, `migrate deploy` and `generate`. Never `migrate dev`, `migrate reset`, `db push` or `--accept-data-loss`.
- **Generates from your migration history**, replayed on a shadow database, not from the current state of your local database: drift never leaks into a migration.
- **Reads the SQL.** Destructive changes (dropped table or column, type change, removed enum value) block. Risky changes (required column without default, new `NOT NULL`, new unique constraint) warn.
- **Turns a drop + add into a real rename** with `--rename User.name:fullName`.
- **Verifies before writing.** The whole history plus the new migration is replayed on the shadow database, and the result must match `schema.prisma` exactly.
- **Touches local databases only**, unless you allow a host explicitly.
- **Speaks JSON** (`--json`), so an agent knows what happened and what to do next.

## Example

```
$ npx prisma-safe-migrate create add_full_name
✖ Blocked: this migration loses data. Nothing was written.
  data-loss  drop-column          column User.name is dropped
  warning    rename-suspected     User.name dropped and User.fullName added: a rename? Use --rename User.name:fullName
  warning    add-required-column  required column User.fullName has no default: fails if the table has rows
  npx prisma-safe-migrate create add_full_name --rename User.name:fullName
  npx prisma-safe-migrate create add_full_name --allow drop-column:User.name
```

```
$ npx prisma-safe-migrate create add_full_name --rename User.name:fullName
✔ prisma/migrations/20261226101500_add_full_name/migration.sql
  -- Renames declared with --rename
  ALTER TABLE "User" RENAME COLUMN "name" TO "fullName";
  verified: migration history + this migration = schema
```

## Commands

| Command            | What it does                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `create <name>`    | Generates, analyzes, verifies and writes a new migration. With `--apply`, also applies it to the local database and regenerates the client. |
| `apply`            | Applies pending migrations to the local database (`migrate deploy`), checks for drift, regenerates the client.                              |
| `check`            | For CI: fails when `schema.prisma` has changes that no migration covers.                                                                    |
| `review <file...>` | Analyzes existing `migration.sql` files, for example the ones added by a pull request.                                                      |

| Option                        | Meaning                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| `--json`                      | Machine-readable output on stdout.                                                            |
| `--allow <rule>:<target>`     | Accepts one destructive change, e.g. `--allow drop-column:User.name`. Repeatable.             |
| `--rename <old>:<new>`        | Declares a rename: `User.name:fullName` for a column, `Post:Article` for a table. Repeatable. |
| `--apply`                     | (`create`) Applies the new migration to the local database.                                   |
| `--allow-host <host>`         | Accepts a database host that is not local, e.g. a Docker Compose service name. Repeatable.    |
| `--schema <path>`             | Schema file or folder, when the Prisma configuration does not provide it.                     |
| `--shadow-database-url <url>` | (Prisma 6) Shadow database URL, when the schema does not configure `shadowDatabaseUrl`.       |

Tables and columns are written as they appear in the database (after `@@map` / `@map`), because that is what the SQL contains.

## Exit codes

| Code | Meaning                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------- |
| `0`  | Success, nothing to migrate, schema in sync, or review without unacknowledged data loss.                            |
| `1`  | Unexpected error (Prisma failure, invalid configuration).                                                           |
| `2`  | Blocked: a destructive change was not acknowledged. Nothing was written.                                            |
| `3`  | Drift: the local database does not match the migration history. Nothing was reset.                                  |
| `4`  | Out of sync (`check`): the schema has changes without a migration.                                                  |
| `5`  | Refused: the database is not local and its host was not allowed.                                                    |
| `6`  | Verification failed: replaying the history plus the new migration does not produce the schema. Nothing was written. |

## Safety rules

| Rule                  | Severity  | Detects                                                                                         |
| --------------------- | --------- | ----------------------------------------------------------------------------------------------- |
| `drop-table`          | data-loss | A table is dropped (SQLite table redefinitions are recognized and not reported).                |
| `drop-column`         | data-loss | A column is dropped.                                                                            |
| `alter-column-type`   | data-loss | A column changes type.                                                                          |
| `drop-enum-value`     | data-loss | A value is removed from an enum (PostgreSQL type or MySQL inline enum).                         |
| `delete-statement`    | data-loss | A hand-written `DELETE` or `TRUNCATE` in the migration.                                         |
| `add-required-column` | warning   | A `NOT NULL` column without default is added to an existing table: fails if the table has rows. |
| `set-not-null`        | warning   | An existing column becomes `NOT NULL`: fails if it contains nulls.                              |
| `add-unique`          | warning   | A unique constraint or index is added on existing columns: fails if values are duplicated.      |
| `rename-suspected`    | warning   | A column is dropped and another one of the same type added in the same table.                   |
| `update-statement`    | warning   | A hand-written `UPDATE` in the migration.                                                       |

Only `data-loss` findings block. Each one must be acknowledged with `--allow` or resolved with `--rename`.

## Using it with AI agents

Add this to your `AGENTS.md` / `CLAUDE.md`:

```markdown
- Never run `prisma migrate dev`, `prisma migrate reset` or `prisma db push`.
- After changing schema.prisma, run `npx prisma-safe-migrate create <name> --apply --json`.
- Exit code 2: show the findings to the user and ask before re-running with `--allow` or `--rename`.
- Exit code 3: show the drift to the user. Never try to fix it by resetting the database.
```

Ready-made integrations ship with the package: a Claude Code skill, a Claude Code hook that blocks `prisma migrate dev` / `reset` / `db push` and points to this tool, and a Cursor rule. See [integrations/](integrations/README.md).

## Supported versions

- **Prisma 6 and 7**, with PostgreSQL, MySQL / MariaDB and SQLite.
- **Node.js 22.12 or later.**
- A **shadow database** for PostgreSQL and MySQL, exactly like `prisma migrate dev` needs. SQLite needs nothing.
- **Prisma 8** removes `migrate dev` and ships a new migration system (`prisma migration plan`, `prisma db migrate`). This tool targets projects that stay on Prisma 6 or 7. What it could bring to Prisma 8 projects is under consideration.

## How it works

See [docs/how-it-works.md](docs/how-it-works.md), and [docs/compatibility.md](docs/compatibility.md) for the Prisma behaviors it relies on.

## License

MIT
