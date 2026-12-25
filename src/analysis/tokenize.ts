type State = "code" | "single-quote" | "double-quote" | "backtick" | "line-comment" | "block-comment";

/**
 * Splits SQL into statements on top-level semicolons. Comments are removed; strings and quoted
 * identifiers are kept verbatim, and a semicolon inside them does not split.
 */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current: string = "";
  let state: State = "code";
  for (let index: number = 0; index < sql.length; index += 1) {
    const char: string = sql.charAt(index);
    const next: string = sql.charAt(index + 1);
    switch (state) {
      case "code":
        if (char === "-" && next === "-") {
          state = "line-comment";
          index += 1;
        } else if (char === "/" && next === "*") {
          state = "block-comment";
          index += 1;
        } else if (char === ";") {
          statements.push(current);
          current = "";
        } else {
          current += char;
          state = char === "'" ? "single-quote" : char === '"' ? "double-quote" : char === "`" ? "backtick" : "code";
        }
        break;
      case "single-quote":
      case "double-quote":
      case "backtick":
        current += char;
        if (char === closingQuote(state)) {
          if (next === char) {
            current += next;
            index += 1;
          } else {
            state = "code";
          }
        }
        break;
      case "line-comment":
        if (char === "\n") {
          current += char;
          state = "code";
        }
        break;
      case "block-comment":
        if (char === "*" && next === "/") {
          current += " ";
          state = "code";
          index += 1;
        }
        break;
    }
  }
  statements.push(current);
  return statements.map((statement) => statement.trim()).filter((statement) => statement !== "");
}

/**
 * Splits `text` on `separator` characters that are outside parentheses, strings and quoted identifiers.
 * Used for column lists and type arguments.
 */
export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let current: string = "";
  let depth: number = 0;
  let quote: string | null = null;
  for (const char of text) {
    if (quote !== null) {
      current += char;
      if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    } else if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

function closingQuote(state: "single-quote" | "double-quote" | "backtick"): string {
  switch (state) {
    case "single-quote":
      return "'";
    case "double-quote":
      return '"';
    case "backtick":
      return "`";
  }
}
