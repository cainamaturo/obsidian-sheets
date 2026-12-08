export type TokenType =
  | "number"
  | "string"
  | "boolean"
  | "error"
  | "ident"
  | "quotedIdent"
  | "op"
  | "lparen"
  | "rparen"
  | "comma"
  | "colon"
  | "bang"
  | "eof";

export interface Token {
  type: TokenType;
  value: string;
  start: number;
  end: number;
}

const ERROR_LITERALS = [
  "#DIV/0!",
  "#VALUE!",
  "#REF!",
  "#NAME?",
  "#N/A",
  "#NUM!",
  "#CYCLE!",
  "#ERROR!",
];

const TWO_CHAR_OPS = new Set(["<>", "!=", "<=", ">="]);
const ONE_CHAR_OPS = new Set(["+", "-", "*", "/", "^", "&", "%", "=", "<", ">"]);

export function tokenizeFormula(input: string): {
  tokens: Token[];
  error?: string;
} {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  // Skip optional leading '='
  while (i < len && isSpace(input[i]!)) i++;
  if (i < len && input[i] === "=") i++;

  while (i < len) {
    const ch = input[i]!;
    if (isSpace(ch)) {
      i++;
      continue;
    }

    const start = i;

    // String literal "..." with "" escape
    if (ch === '"') {
      i++;
      let str = "";
      let closed = false;
      while (i < len) {
        if (input[i] === '"') {
          if (i + 1 < len && input[i + 1] === '"') {
            str += '"';
            i += 2;
          } else {
            i++;
            closed = true;
            break;
          }
        } else {
          str += input[i]!;
          i++;
        }
      }
      if (!closed) {
        return { tokens, error: "Unterminated string literal" };
      }
      tokens.push({ type: "string", value: str, start, end: i });
      continue;
    }

    // Quoted sheet identifier '...' with '' escape
    if (ch === "'") {
      i++;
      let name = "";
      let closed = false;
      while (i < len) {
        if (input[i] === "'") {
          if (i + 1 < len && input[i + 1] === "'") {
            name += "'";
            i += 2;
          } else {
            i++;
            closed = true;
            break;
          }
        } else {
          name += input[i]!;
          i++;
        }
      }
      if (!closed) {
        return { tokens, error: "Unterminated sheet name" };
      }
      tokens.push({ type: "quotedIdent", value: name, start, end: i });
      continue;
    }

    // Error literal (#REF!, #DIV/0!, etc.)
    if (ch === "#") {
      const upperRest = input.slice(i).toUpperCase();
      const matched = ERROR_LITERALS.find((lit) => upperRest.startsWith(lit));
      if (matched) {
        i += matched.length;
        tokens.push({ type: "error", value: matched, start, end: i });
        continue;
      }
      return { tokens, error: `Unknown error literal at position ${start}` };
    }

    // Number literal (including decimals and scientific notation)
    if (isDigit(ch) || (ch === "." && i + 1 < len && isDigit(input[i + 1]!))) {
      let hasDot = ch === ".";
      i++;
      while (i < len) {
        const c = input[i]!;
        if (isDigit(c)) {
          i++;
        } else if (c === "." && !hasDot) {
          hasDot = true;
          i++;
        } else {
          break;
        }
      }
      // Optional exponent: e.g. 1e-5
      if (i < len && (input[i] === "e" || input[i] === "E")) {
        let expIdx = i + 1;
        if (expIdx < len && (input[expIdx] === "+" || input[expIdx] === "-")) {
          expIdx++;
        }
        if (expIdx < len && isDigit(input[expIdx]!)) {
          i = expIdx + 1;
          while (i < len && isDigit(input[i]!)) i++;
        }
      }
      tokens.push({
        type: "number",
        value: input.slice(start, i),
        start,
        end: i,
      });
      continue;
    }

    // Punctuation
    if (ch === "(") {
      i++;
      tokens.push({ type: "lparen", value: "(", start, end: i });
      continue;
    }
    if (ch === ")") {
      i++;
      tokens.push({ type: "rparen", value: ")", start, end: i });
      continue;
    }
    if (ch === "," || ch === ";") {
      i++;
      tokens.push({ type: "comma", value: ch, start, end: i });
      continue;
    }
    if (ch === ":") {
      i++;
      tokens.push({ type: "colon", value: ":", start, end: i });
      continue;
    }
    if (ch === "!" && (i + 1 >= len || input[i + 1] !== "=")) {
      i++;
      tokens.push({ type: "bang", value: "!", start, end: i });
      continue;
    }

    // Two-character operators
    if (i + 1 < len) {
      const two = input.slice(i, i + 2);
      if (TWO_CHAR_OPS.has(two)) {
        i += 2;
        tokens.push({ type: "op", value: two, start, end: i });
        continue;
      }
    }

    // Single-character operators
    if (ONE_CHAR_OPS.has(ch)) {
      i++;
      tokens.push({ type: "op", value: ch, start, end: i });
      continue;
    }

    // Identifier / cell reference / boolean / unquoted sheet name
    if (isIdentStart(ch)) {
      i++;
      while (i < len && isIdentPart(input[i]!)) {
        i++;
      }
      const raw = input.slice(start, i);
      const upper = raw.toUpperCase();
      if (upper === "TRUE" || upper === "FALSE") {
        // Only treat as boolean when not followed by '(' or '!'
        const nextNonSpace = peekNonSpace(input, i);
        if (nextNonSpace !== "(" && nextNonSpace !== "!") {
          tokens.push({ type: "boolean", value: upper, start, end: i });
          continue;
        }
      }
      tokens.push({ type: "ident", value: raw, start, end: i });
      continue;
    }

    return { tokens, error: `Unexpected character '${ch}' at position ${start}` };
  }

  tokens.push({ type: "eof", value: "", start: len, end: len });
  return { tokens };
}

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

const UNICODE_LETTER_RE = /\p{L}/u;

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === "_" ||
    ch === "$"
  ) {
    return true;
  }
  return code > 127 && UNICODE_LETTER_RE.test(ch);
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch) || ch === ".";
}

function peekNonSpace(input: string, from: number): string | undefined {
  let idx = from;
  while (idx < input.length && isSpace(input[idx]!)) idx++;
  return input[idx];
}
