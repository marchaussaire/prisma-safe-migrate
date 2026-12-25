import { normalizeName } from "./ddl.ts";
import { splitStatements } from "./tokenize.ts";
import type { StructuralChange } from "./compare.ts";

const DELETE: RegExp = /^DELETE\s+FROM\s+((?:[`"][^`"]+[`"]|\w+)(?:\.(?:[`"][^`"]+[`"]|\w+))?)/i;
const TRUNCATE: RegExp = /^TRUNCATE\s+(?:TABLE\s+)?((?:[`"][^`"]+[`"]|\w+)(?:\.(?:[`"][^`"]+[`"]|\w+))?)/i;
const UPDATE: RegExp = /^UPDATE\s+((?:[`"][^`"]+[`"]|\w+)(?:\.(?:[`"][^`"]+[`"]|\w+))?)/i;

/**
 * Statements that change data rather than structure. Prisma never generates them: they come from hand
 * edits, which the structural comparison cannot see.
 */
export function findDataStatements(sql: string): StructuralChange[] {
  const changes: StructuralChange[] = [];
  for (const statement of splitStatements(sql)) {
    const deletion: RegExpExecArray | null = DELETE.exec(statement) ?? TRUNCATE.exec(statement);
    if (deletion?.[1] !== undefined) {
      changes.push({
        rule: "delete-statement",
        target: { kind: "statement", table: normalizeName(deletion[1]), statement },
      });
      continue;
    }
    const update: RegExpExecArray | null = UPDATE.exec(statement);
    if (update?.[1] !== undefined) {
      changes.push({
        rule: "update-statement",
        target: { kind: "statement", table: normalizeName(update[1]), statement },
      });
    }
  }
  return changes;
}
