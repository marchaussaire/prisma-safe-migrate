# Changelog

## 0.1.0 (unreleased)

- `create`, `apply`, `check` and `review` commands, for Prisma 6 and 7 with PostgreSQL, MySQL / MariaDB and SQLite.
- Structural analysis of migrations: dropped tables and columns, type changes, removed enum values and hand-written `DELETE` / `TRUNCATE` block; risky changes warn.
- `--rename` for tables and columns, keeping the data.
- Verification of every new migration by replaying the history on the shadow database.
- `--json` output for CI and AI agents; Claude Code skill and hook, Cursor rule.
