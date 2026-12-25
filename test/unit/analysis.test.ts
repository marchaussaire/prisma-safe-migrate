import { describe, expect, it } from "vitest";
import { analyzeMigration, assertAllowancesMatch, blockingFindings } from "../../src/analysis/analyze.ts";
import { parseDdl } from "../../src/analysis/ddl.ts";
import { splitStatements } from "../../src/analysis/tokenize.ts";
import type { Allowance, Finding, Rename, Structure } from "../../src/types.ts";

/** Canonical DDL as Prisma renders it for PostgreSQL (captured from Prisma 6.19). */
const POSTGRES_BEFORE: string = `-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "public"."Role" AS ENUM ('USER', 'ADMIN', 'GUEST');

-- CreateTable
CREATE TABLE "public"."Post" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "authorId" INTEGER NOT NULL,

    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."User" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nickname" TEXT,
    "role" "public"."Role" NOT NULL DEFAULT 'USER',

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "public"."User"("email" ASC);

-- AddForeignKey
ALTER TABLE "public"."Post" ADD CONSTRAINT "Post_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
`;

const MYSQL_BEFORE: string = `-- CreateTable
CREATE TABLE \`User\` (
    \`id\` INTEGER NOT NULL AUTO_INCREMENT,
    \`email\` VARCHAR(191) NOT NULL,
    \`name\` VARCHAR(191) NOT NULL,
    \`role\` ENUM('USER', 'ADMIN', 'GUEST') NOT NULL DEFAULT 'USER',
    \`price\` DECIMAL(65, 30) NOT NULL DEFAULT 0.0,

    UNIQUE INDEX \`User_email_key\`(\`email\`),
    PRIMARY KEY (\`id\`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
`;

const SQLITE_BEFORE: string = `-- CreateTable
CREATE TABLE "User" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email" ASC);
`;

function analyze(
  before: string,
  after: string,
  renames: Rename[] = [],
  allowances: Allowance[] = [],
  sql: string = "",
): Finding[] {
  return analyzeMigration({ before: parseDdl(before), after: parseDdl(after), sql, renames, allowances });
}

function summary(findings: readonly Finding[]): string[] {
  return findings.map((finding) => `${finding.rule} ${finding.message}`).sort();
}

describe("splitStatements", () => {
  it("ignores semicolons in strings, quoted identifiers and comments", () => {
    const sql: string = `-- a; comment\nINSERT INTO "a;b" VALUES ('x;y', 'it''s');\n/* c; */ SELECT \`d;e\`;\nSELECT 1`;
    expect(splitStatements(sql)).toEqual([`INSERT INTO "a;b" VALUES ('x;y', 'it''s')`, "SELECT `d;e`", "SELECT 1"]);
  });
});

describe("parseDdl", () => {
  it("parses PostgreSQL tables, enums and unique keys, without the default schema", () => {
    const structure: Structure = parseDdl(POSTGRES_BEFORE);
    expect([...structure.tables.keys()].sort()).toEqual(["Post", "User"]);
    expect(structure.enums.get("Role")).toEqual(["USER", "ADMIN", "GUEST"]);
    expect(structure.uniqueKeys).toEqual([{ table: "User", columns: ["email"] }]);
    expect(structure.tables.get("User")?.columns.get("role")).toEqual({
      name: "role",
      type: "Role",
      notNull: true,
      hasDefault: true,
      enumValues: null,
    });
    expect(structure.tables.get("User")?.columns.get("id")?.hasDefault).toBe(true);
    expect(structure.tables.get("User")?.columns.get("nickname")?.notNull).toBe(false);
  });

  it("parses MySQL inline enums, inline unique indexes and parameterized types", () => {
    const structure: Structure = parseDdl(MYSQL_BEFORE);
    expect(structure.tables.get("User")?.columns.get("role")?.enumValues).toEqual(["USER", "ADMIN", "GUEST"]);
    expect(structure.tables.get("User")?.columns.get("price")?.type).toBe("DECIMAL(65, 30)");
    expect(structure.tables.get("User")?.columns.get("id")?.hasDefault).toBe(true);
    expect(structure.uniqueKeys).toEqual([{ table: "User", columns: ["email"] }]);
  });

  it("parses SQLite tables", () => {
    const structure: Structure = parseDdl(SQLITE_BEFORE);
    expect([...(structure.tables.get("User")?.columns.keys() ?? [])]).toEqual(["id", "email", "name"]);
  });
});

describe("analyzeMigration", () => {
  it("reports nothing when the structure does not change", () => {
    expect(analyze(POSTGRES_BEFORE, POSTGRES_BEFORE)).toEqual([]);
  });

  it("reports a dropped table", () => {
    const after: string = POSTGRES_BEFORE.replace(/-- CreateTable\nCREATE TABLE "public"."Post"[\s\S]*?\);\n/, "");
    expect(summary(analyze(POSTGRES_BEFORE, after))).toEqual(["drop-table table Post is dropped"]);
  });

  it("reports a dropped column and a suspected rename", () => {
    const after: string = SQLITE_BEFORE.replace('"name" TEXT NOT NULL', '"fullName" TEXT NOT NULL');
    expect(summary(analyze(SQLITE_BEFORE, after)).map((line) => line.split(" ")[0])).toEqual([
      "add-required-column",
      "drop-column",
      "rename-suspected",
    ]);
  });

  it("applies a declared rename before comparing", () => {
    const after: string = SQLITE_BEFORE.replace('"name" TEXT NOT NULL', '"fullName" TEXT NOT NULL');
    expect(analyze(SQLITE_BEFORE, after, [{ kind: "column", table: "User", from: "name", to: "fullName" }])).toEqual(
      [],
    );
  });

  it("refuses a rename that matches nothing", () => {
    expect(() =>
      analyze(SQLITE_BEFORE, SQLITE_BEFORE, [{ kind: "column", table: "User", from: "nope", to: "x" }]),
    ).toThrow(/does not match/);
  });

  it("reports a type change, a new NOT NULL and a new unique key", () => {
    const after: string = POSTGRES_BEFORE.replace('"title" TEXT NOT NULL', '"title" INTEGER NOT NULL')
      .replace('"nickname" TEXT,', '"nickname" TEXT NOT NULL,')
      .replace(
        "-- AddForeignKey",
        'CREATE UNIQUE INDEX "Post_title_key" ON "public"."Post"("title" ASC);\n-- AddForeignKey',
      );
    expect(summary(analyze(POSTGRES_BEFORE, after)).map((line) => line.split(" ")[0])).toEqual([
      "add-unique",
      "alter-column-type",
      "set-not-null",
    ]);
  });

  it("reports enum values removed from a PostgreSQL type and from a MySQL inline enum", () => {
    expect(summary(analyze(POSTGRES_BEFORE, POSTGRES_BEFORE.replace(", 'GUEST'", "")))).toEqual([
      "drop-enum-value enum Role loses GUEST",
    ]);
    const mysqlAfter: string = MYSQL_BEFORE.replace(", 'GUEST'", "");
    expect(summary(analyze(MYSQL_BEFORE, mysqlAfter))).toEqual(["drop-enum-value enum User.role loses GUEST"]);
  });

  it("does not report a required column with a default or a new table", () => {
    const after: string =
      SQLITE_BEFORE.replace(
        '"name" TEXT NOT NULL',
        '"name" TEXT NOT NULL,\n    "active" BOOLEAN NOT NULL DEFAULT true',
      ) +
      'CREATE TABLE "Tag" ("id" INTEGER NOT NULL PRIMARY KEY, "label" TEXT NOT NULL);\nCREATE UNIQUE INDEX "Tag_label_key" ON "Tag"("label" ASC);';
    expect(analyze(SQLITE_BEFORE, after)).toEqual([]);
  });

  it("reports hand-written data statements, not those in strings or comments", () => {
    const sql: string = `DELETE FROM "User" WHERE id = 1;\nTRUNCATE TABLE "Post";\nUPDATE "User" SET name = 'DELETE FROM x';\n-- DELETE FROM "Nope";`;
    expect(summary(analyze(SQLITE_BEFORE, SQLITE_BEFORE, [], [], sql))).toEqual([
      "delete-statement rows of Post are deleted",
      "delete-statement rows of User are deleted",
      "update-statement rows of User are updated",
    ]);
  });

  it("acknowledges an allowed data loss and validates allowances", () => {
    const after: string = SQLITE_BEFORE.replace(',\n    "name" TEXT NOT NULL', "");
    const allowances: Allowance[] = [{ rule: "drop-column", target: "User.name" }];
    const findings: Finding[] = analyze(SQLITE_BEFORE, after, [], allowances);
    expect(blockingFindings(findings)).toEqual([]);
    expect(() => {
      assertAllowancesMatch(allowances, findings);
    }).not.toThrow();
    expect(() => {
      assertAllowancesMatch([{ rule: "drop-column", target: "User.typo" }], findings);
    }).toThrow(/matches no change/);
    expect(() => {
      assertAllowancesMatch([{ rule: "add-unique", target: "User(email)" }], findings);
    }).toThrow(/is a warning/);
  });
});
