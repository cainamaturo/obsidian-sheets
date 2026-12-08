import { labelToColIndex, MAX_ROWS } from "../model/address";
import type { CellErrorCode } from "../model/types";
import { tokenizeFormula, type Token } from "./tokenizer";

export type BinaryOp =
  | "+"
  | "-"
  | "*"
  | "/"
  | "^"
  | "&"
  | "="
  | "<>"
  | "!="
  | "<"
  | "<="
  | ">"
  | ">=";

export type FormulaNode =
  | { type: "number"; value: number }
  | { type: "string"; value: string }
  | { type: "boolean"; value: boolean }
  | { type: "error"; code: CellErrorCode }
  | {
      type: "cellRef";
      sheet?: string;
      col: number;
      row: number;
      colAbs: boolean;
      rowAbs: boolean;
    }
  | {
      type: "rangeRef";
      sheet?: string;
      startCol: number | null;
      startRow: number | null;
      endCol: number | null;
      endRow: number | null;
      startColAbs: boolean;
      startRowAbs: boolean;
      endColAbs: boolean;
      endRowAbs: boolean;
    }
  | { type: "unary"; op: "+" | "-" | "%"; operand: FormulaNode }
  | { type: "binary"; op: BinaryOp; left: FormulaNode; right: FormulaNode }
  | { type: "call"; name: string; args: FormulaNode[] };

export interface ParsedFormula {
  ast?: FormulaNode;
  error?: string;
}

interface RefAtom {
  col: number | null;
  row: number | null;
  colAbs: boolean;
  rowAbs: boolean;
}

const CELL_REF_RE = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,5})$/;
const COL_ONLY_RE = /^(\$?)([A-Za-z]{1,3})$/;
const ROW_ONLY_RE = /^(\$?)([1-9][0-9]{0,5})$/;

export function parseFormula(formula: string): ParsedFormula {
  const lexed = tokenizeFormula(formula);
  if (lexed.error) {
    return { error: lexed.error };
  }
  const parser = new Parser(lexed.tokens);
  try {
    const ast = parser.parseExpression();
    if (parser.peek().type !== "eof") {
      return {
        error: `Unexpected token '${parser.peek().value}'`,
      };
    }
    return { ast };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Formula syntax error",
    };
  }
}

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  peek(offset = 0): Token {
    const idx = Math.min(this.pos + offset, this.tokens.length - 1);
    return this.tokens[idx]!;
  }

  private next(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) {
      this.pos++;
    }
    return tok;
  }

  parseExpression(): FormulaNode {
    return this.parseComparison();
  }

  private parseComparison(): FormulaNode {
    let left = this.parseConcat();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "=" ||
        this.peek().value === "<>" ||
        this.peek().value === "!=" ||
        this.peek().value === "<" ||
        this.peek().value === "<=" ||
        this.peek().value === ">" ||
        this.peek().value === ">=")
    ) {
      const op = this.next().value as BinaryOp;
      const right = this.parseConcat();
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  private parseConcat(): FormulaNode {
    let left = this.parseAdditive();
    while (this.peek().type === "op" && this.peek().value === "&") {
      this.next();
      const right = this.parseAdditive();
      left = { type: "binary", op: "&", left, right };
    }
    return left;
  }

  private parseAdditive(): FormulaNode {
    let left = this.parseMultiplicative();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "+" || this.peek().value === "-")
    ) {
      const op = this.next().value as "+" | "-";
      const right = this.parseMultiplicative();
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): FormulaNode {
    let left = this.parseExponent();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "*" || this.peek().value === "/")
    ) {
      const op = this.next().value as "*" | "/";
      const right = this.parseExponent();
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  private parseExponent(): FormulaNode {
    const base = this.parseUnary();
    if (this.peek().type === "op" && this.peek().value === "^") {
      this.next();
      const exp = this.parseExponent();
      return { type: "binary", op: "^", left: base, right: exp };
    }
    return base;
  }

  private parseUnary(): FormulaNode {
    if (
      this.peek().type === "op" &&
      (this.peek().value === "+" || this.peek().value === "-")
    ) {
      const op = this.next().value as "+" | "-";
      const operand = this.parseUnary();
      return { type: "unary", op, operand };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): FormulaNode {
    let node = this.parsePrimary();
    while (this.peek().type === "op" && this.peek().value === "%") {
      this.next();
      node = { type: "unary", op: "%", operand: node };
    }
    return node;
  }

  private parsePrimary(): FormulaNode {
    const tok = this.peek();

    if (tok.type === "lparen") {
      this.next();
      const expr = this.parseExpression();
      if (this.peek().type !== "rparen") {
        throw new Error("Missing closing parenthesis ')'");
      }
      this.next();
      return expr;
    }

    if (tok.type === "string") {
      this.next();
      return { type: "string", value: tok.value };
    }

    if (tok.type === "boolean") {
      this.next();
      return { type: "boolean", value: tok.value === "TRUE" };
    }

    if (tok.type === "error") {
      this.next();
      return { type: "error", code: tok.value as CellErrorCode };
    }

    // Whole-row range like 2:5 or 2:10
    if (tok.type === "number") {
      if (this.peek(1).type === "colon") {
        return this.parseRangeFromCurrent(undefined);
      }
      this.next();
      const value = Number(tok.value);
      if (!Number.isFinite(value)) {
        return { type: "error", code: "#NUM!" };
      }
      return { type: "number", value };
    }

    // Quoted sheet name: 'My Sheet'!A1 or 'My Sheet'!A1:B10
    if (tok.type === "quotedIdent") {
      const sheetName = this.next().value;
      if (this.peek().type !== "bang") {
        throw new Error(`Expected '!' after sheet name '${sheetName}'`);
      }
      this.next();
      return this.parseRefAfterSheet(sheetName);
    }

    if (tok.type === "ident") {
      // Unquoted sheet reference: Sheet2!A1
      if (this.peek(1).type === "bang") {
        const sheetName = this.next().value;
        this.next(); // consume '!'
        return this.parseRefAfterSheet(sheetName);
      }

      // Function call: SUM(...)
      if (this.peek(1).type === "lparen") {
        const fnName = this.next().value.toUpperCase();
        this.next(); // consume '('
        const args: FormulaNode[] = [];
        if (this.peek().type !== "rparen") {
          for (;;) {
            args.push(this.parseExpression());
            if (this.peek().type === "comma") {
              this.next();
            } else {
              break;
            }
          }
        }
        if (this.peek().type !== "rparen") {
          throw new Error(`Missing ')' in call to ${fnName}`);
        }
        this.next();
        return { type: "call", name: fnName, args };
      }

      return this.parseRefAfterSheet(undefined);
    }

    throw new Error(`Unexpected token '${tok.value || "end of formula"}'`);
  }

  private parseRefAfterSheet(sheet: string | undefined): FormulaNode {
    if (this.peek().type === "error") {
      const errTok = this.next();
      return { type: "error", code: errTok.value as CellErrorCode };
    }

    if (this.peek(1).type === "colon") {
      return this.parseRangeFromCurrent(sheet);
    }

    const tok = this.next();
    if (tok.type !== "ident") {
      throw new Error(`Expected cell reference, found '${tok.value}'`);
    }

    const atom = parseRefAtom(tok.value);
    if (!atom || atom.col === null || atom.row === null) {
      return { type: "error", code: "#NAME?" };
    }

    return {
      type: "cellRef",
      sheet,
      col: atom.col,
      row: atom.row,
      colAbs: atom.colAbs,
      rowAbs: atom.rowAbs,
    };
  }

  private parseRangeFromCurrent(sheet: string | undefined): FormulaNode {
    const startTok = this.next();
    this.next(); // consume ':'
    const endTok = this.next();

    if (
      (startTok.type !== "ident" && startTok.type !== "number") ||
      (endTok.type !== "ident" && endTok.type !== "number")
    ) {
      return { type: "error", code: "#REF!" };
    }

    const startAtom = parseRefAtom(startTok.value);
    const endAtom = parseRefAtom(endTok.value);
    if (!startAtom || !endAtom) {
      return { type: "error", code: "#REF!" };
    }

    // Disallow mixing pure-row with pure-col (e.g., 1:A)
    const startHasCol = startAtom.col !== null;
    const endHasCol = endAtom.col !== null;
    const startHasRow = startAtom.row !== null;
    const endHasRow = endAtom.row !== null;
    if (startHasCol !== endHasCol && !(startHasRow && endHasRow)) {
      return { type: "error", code: "#REF!" };
    }

    return {
      type: "rangeRef",
      sheet,
      startCol: startAtom.col,
      startRow: startAtom.row,
      endCol: endAtom.col,
      endRow: endAtom.row,
      startColAbs: startAtom.colAbs,
      startRowAbs: startAtom.rowAbs,
      endColAbs: endAtom.colAbs,
      endRowAbs: endAtom.rowAbs,
    };
  }
}

export function parseRefAtom(raw: string): RefAtom | null {
  const cellMatch = CELL_REF_RE.exec(raw);
  if (cellMatch) {
    const col = labelToColIndex(cellMatch[2]!);
    const row = Number.parseInt(cellMatch[4]!, 10) - 1;
    if (col < 0 || row < 0 || row >= MAX_ROWS) return null;
    return {
      col,
      row,
      colAbs: cellMatch[1] === "$",
      rowAbs: cellMatch[3] === "$",
    };
  }

  const colMatch = COL_ONLY_RE.exec(raw);
  if (colMatch) {
    const col = labelToColIndex(colMatch[2]!);
    if (col < 0) return null;
    return {
      col,
      row: null,
      colAbs: colMatch[1] === "$",
      rowAbs: false,
    };
  }

  const rowMatch = ROW_ONLY_RE.exec(raw);
  if (rowMatch) {
    const row = Number.parseInt(rowMatch[2]!, 10) - 1;
    if (row < 0 || row >= MAX_ROWS) return null;
    return {
      col: null,
      row,
      colAbs: false,
      rowAbs: rowMatch[1] === "$",
    };
  }

  return null;
}
