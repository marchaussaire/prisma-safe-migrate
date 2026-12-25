import { describe, expect, it } from "vitest";
import { parseCli } from "../../src/cli/args.ts";
import type { ParsedCli } from "../../src/cli/args.ts";

describe("parseCli", () => {
  it("parses create with every option", () => {
    const cli: ParsedCli = parseCli([
      "create",
      "add_full_name",
      "--allow",
      "drop-column:User.name",
      "--rename",
      "User.name:fullName",
      "--rename",
      "Post:Article",
      "--apply",
      "--json",
      "--allow-host",
      "db",
    ]);
    expect(cli.json).toBe(true);
    expect(cli.allowedHosts).toEqual(["db"]);
    expect(cli.command).toEqual({
      command: "create",
      name: "add_full_name",
      allowances: [{ rule: "drop-column", target: "User.name" }],
      renames: [
        { kind: "column", table: "User", from: "name", to: "fullName" },
        { kind: "table", from: "Post", to: "Article" },
      ],
      apply: true,
    });
  });

  it("parses review with several files", () => {
    expect(parseCli(["review", "a/migration.sql", "b/migration.sql"]).command).toEqual({
      command: "review",
      files: ["a/migration.sql", "b/migration.sql"],
      allowances: [],
    });
  });

  it.each([
    [["create"], /exactly one migration name/],
    [["create", "a", "b"], /exactly one migration name/],
    [["apply", "--rename", "A:B"], /takes no argument/],
    [["review"], /at least one migration file/],
    [["review", "x", "--apply"], /accepts --allow/],
    [["create", "x", "--allow", "drop-column"], /expected <rule>:<target>/],
    [["create", "x", "--allow", "not-a-rule:User"], /expected <rule>:<target>/],
    [["create", "x", "--rename", "User.name"], /Invalid --rename/],
    [["create", "x", "--unknown"], /Unknown option/],
    [["deploy"], /Unknown command "deploy"/],
    [[], /No command given/],
  ])("refuses %j", (argv, message) => {
    expect(() => parseCli(argv)).toThrow(message);
  });

  it("recognizes help and version", () => {
    expect(parseCli(["--help"]).command).toEqual({ command: "help" });
    expect(parseCli(["--version"]).command).toEqual({ command: "version" });
  });
});
