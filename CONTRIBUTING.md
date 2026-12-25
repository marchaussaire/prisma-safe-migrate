# Contributing

Thanks for helping! Bug reports about the analyzer (a data loss that was not reported, or a false alarm) are the most valuable contributions: please include the schema change and the SQL Prisma generated.

## Setup

```bash
npm ci
npm run compilation   # type check
npm run lint
npm run test:unit
npm run test:e2e      # needs Docker: starts PostgreSQL and MySQL with testcontainers
```

`npm run dev:databases` starts PostgreSQL, MySQL and MariaDB for manual experiments; `npm run prisma6 -- …` and `npm run prisma7 -- …` run either Prisma version.

## Principles

- Every database operation goes through the Prisma CLI of the user's project; the list of Prisma commands the tool may run is closed (`src/safety/commands.ts`).
- Nothing is written before every check passed.
- Prisma behaviors the tool relies on are documented in [docs/compatibility.md](docs/compatibility.md): update it when you verify a new Prisma version.
- No runtime dependency.
- Errors are never swallowed: modules throw `SafeMigrateError`, the CLI entry point is the only place that catches.

## Pull requests

- Add or update tests: unit tests for pure logic, an end-to-end scenario for anything that talks to Prisma.
- `npm run format` before committing.
