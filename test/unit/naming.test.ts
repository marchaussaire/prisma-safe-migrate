import { describe, expect, it } from "vitest";
import { assertValidName, formatTimestamp, migrationFolderName } from "../../src/migrations/naming.ts";

describe("assertValidName", () => {
  it.each(["init", "add_full_name", "v2_users"])("accepts %s", (name) => {
    expect(() => {
      assertValidName(name);
    }).not.toThrow();
  });

  it.each([
    ["addFullName", "add_full_name"],
    ["Add full-name", "add_full_name"],
    ["_init_", "init"],
  ])("refuses %s and suggests %s", (name, suggestion) => {
    expect(() => {
      assertValidName(name);
    }).toThrow(`Try "${suggestion}"`);
  });

  it("refuses a name with nothing to suggest", () => {
    expect(() => {
      assertValidName("---");
    }).toThrow(/use snake_case/);
  });
});

describe("migrationFolderName", () => {
  const now: Date = new Date(Date.UTC(2026, 11, 26, 10, 15, 0));

  it("formats the current time in UTC", () => {
    expect(formatTimestamp(now)).toBe("20261226101500");
    expect(migrationFolderName("init", now, [])).toBe("20261226101500_init");
  });

  it("keeps the current time when it sorts after every existing folder", () => {
    expect(migrationFolderName("next", now, ["20261225000000_init"])).toBe("20261226101500_next");
  });

  it("goes one second after the latest folder when the clock is behind", () => {
    expect(migrationFolderName("next", now, ["20261226101500_a", "20261227235959_b"])).toBe("20261228000000_next");
  });

  it("ignores folders without a timestamp", () => {
    expect(migrationFolderName("next", now, ["notes"])).toBe("20261226101500_next");
  });
});
