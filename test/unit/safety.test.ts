import { describe, expect, it } from "vitest";
import { assertAllowedPrismaCommand } from "../../src/safety/commands.ts";
import { assertDistinctDatabases, assertLocalDatabase, redactUrl } from "../../src/safety/urls.ts";

describe("assertLocalDatabase", () => {
  it.each([
    "file:./dev.db",
    "postgresql://u:p@localhost:5432/app",
    "postgres://u:p@127.0.0.1/app",
    "postgresql://u:p@127.0.1.1:5432/app",
    "mysql://root:p@[::1]:3306/app",
    "postgresql://u:p@ignored/app?host=/var/run/postgresql",
    "mysql://root:p@localhost/app?socket=/tmp/mysql.sock",
  ])("accepts %s", (url) => {
    expect(() => {
      assertLocalDatabase(url, "database", []);
    }).not.toThrow();
  });

  it("refuses a remote host and hides the password", () => {
    expect(() => {
      assertLocalDatabase("postgresql://u:topsecret@db.example.com:5432/app", "database", []);
    }).toThrow(/not local.*--allow-host db\.example\.com/s);
    expect(() => {
      assertLocalDatabase("postgresql://u:topsecret@db.example.com:5432/app", "database", []);
    }).not.toThrow(/topsecret/);
  });

  it("accepts a remote host allowed explicitly, case-insensitively", () => {
    expect(() => {
      assertLocalDatabase("mysql://root:p@DB:3306/app", "database", ["db"]);
    }).not.toThrow();
  });

  it("refuses an invalid URL", () => {
    expect(() => {
      assertLocalDatabase("not a url", "database", []);
    }).toThrow(/not a valid URL/);
  });
});

describe("assertDistinctDatabases", () => {
  it("refuses the same database written differently", () => {
    expect(() => {
      assertDistinctDatabases("postgresql://a:b@localhost:5432/app", "postgres://c:d@LOCALHOST/app?schema=public");
    }).toThrow(/shadow database is the main database/);
  });

  it("accepts two databases on the same server", () => {
    expect(() => {
      assertDistinctDatabases("postgresql://a:b@localhost:5432/app", "postgresql://a:b@localhost:5432/shadow");
    }).not.toThrow();
  });

  it("compares SQLite files by URL", () => {
    expect(() => {
      assertDistinctDatabases("file:./dev.db", "file:./dev.db");
    }).toThrow();
  });
});

describe("redactUrl", () => {
  it("hides the password only", () => {
    expect(redactUrl("postgresql://user:secret@localhost:5432/app")).toBe("postgresql://user:***@localhost:5432/app");
    expect(redactUrl("file:./dev.db")).toBe("file:./dev.db");
  });
});

describe("assertAllowedPrismaCommand", () => {
  it.each([["migrate", "diff", "--from-empty"], ["migrate", "deploy"], ["generate"], ["version", "--json"]])(
    "allows prisma %s",
    (...args) => {
      expect(() => {
        assertAllowedPrismaCommand(args);
      }).not.toThrow();
    },
  );

  it.each([
    ["migrate", "dev"],
    ["migrate", "reset", "--force"],
    ["db", "push"],
    ["db", "execute", "--stdin"],
    ["migrate", "status"],
  ])("refuses prisma %s", (...args) => {
    expect(() => {
      assertAllowedPrismaCommand(args);
    }).toThrow(/closed command list/);
  });

  it("refuses a forbidden flag on an allowed command", () => {
    expect(() => {
      assertAllowedPrismaCommand(["migrate", "deploy", "--accept-data-loss"]);
    }).toThrow(/--accept-data-loss/);
  });
});
