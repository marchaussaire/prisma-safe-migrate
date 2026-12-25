---
name: prisma-safe-migrate
description: Create and apply Prisma 6/7 migrations safely after any change to schema.prisma. Use instead of `prisma migrate dev`, `prisma migrate reset` or `prisma db push`, which are interactive or destructive.
---

# Prisma migrations with prisma-safe-migrate

Use this whenever `schema.prisma` (or a file of a multi-file schema) changed and the change must reach the database.

## Never

- `prisma migrate dev`: interactive, fails without a terminal.
- `prisma migrate reset`, `prisma db push`, `--accept-data-loss`, `--force-reset`: they destroy data or skip the migration history.
- Editing a migration that was already applied.

## Do

After changing the schema:

```bash
npx prisma-safe-migrate create <snake_case_name> --apply --json
```

Read the JSON on stdout and act on `status` (the exit code says the same):

| status                | exit code | What to do                                                                                                                                                                                                                                                                  |
| --------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `created`             | 0         | Done: the migration is written, applied to the local database, the client regenerated. Commit the new folder.                                                                                                                                                               |
| `nothing-to-do`       | 0         | The schema already matches the migrations.                                                                                                                                                                                                                                  |
| `blocked`             | 2         | The migration would lose data. **Show the `findings` to the user and ask.** If a column or table was renamed, re-run with `--rename` (see `next`). Only if the user confirms the data loss, re-run with the `--allow` options from `next`. Never add `--allow` on your own. |
| `drift`               | 3         | The local database was changed outside migrations. **Show the `sql` to the user.** Never reset the database to fix it.                                                                                                                                                      |
| `refused`             | 5         | The database is not local. Do not work around it; tell the user.                                                                                                                                                                                                            |
| `verification-failed` | 6         | Report it to the user with the `sql`: it is a bug to report to prisma-safe-migrate.                                                                                                                                                                                         |
| `error`               | 1         | Read `error.message` and `error.details` (Prisma's output), fix the cause (schema error, missing shadow database…), re-run.                                                                                                                                                 |

Names of tables and columns in `--rename` and `--allow` are the database names (after `@@map` / `@map`), exactly as printed in `findings[].allowTarget` and `next`.

## Other commands

- `npx prisma-safe-migrate apply --json`: apply pending migrations (for example after pulling a teammate's migration).
- `npx prisma-safe-migrate check --json`: verify every schema change has a migration (exit code 4 otherwise).
- `npx prisma-safe-migrate review <migration.sql…> --json`: analyze existing migrations.
