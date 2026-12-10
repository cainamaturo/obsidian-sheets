import {
  isCellError,
  makeCellError,
  type EvaluatedValue,
} from "../model/types";
import {
  asScalar,
  BUILTIN_FUNCTIONS,
  compareValues,
  isMatrix,
  toBoolean,
  toNumber,
  toText,
  type FormulaArg,
} from "./functions";
import type { FormulaNode } from "./parser";

export interface FormulaEvalContext {
  currentSheetId: string;
  resolveSheetId(name?: string): string | null;
  getCellValue(sheetId: string, row: number, col: number): EvaluatedValue;
  getSheetUsedBounds(sheetId: string): { maxRow: number; maxCol: number };
  getExchangeRate?(from: string, to: string): number | null;
}

const MAX_RANGE_CELLS = 250_000;

export function evaluateNode(
  node: FormulaNode,
  ctx: FormulaEvalContext,
): EvaluatedValue {
  const res = evaluateArg(node, ctx);
  return asScalar(res);
}

function evaluateArg(
  node: FormulaNode,
  ctx: FormulaEvalContext,
): FormulaArg {
  switch (node.type) {
    case "number":
      return node.value;
    case "string":
      return node.value;
    case "boolean":
      return node.value;
    case "error":
      return makeCellError(node.code);

    case "cellRef": {
      const sheetId = node.sheet
        ? ctx.resolveSheetId(node.sheet)
        : ctx.currentSheetId;
      if (!sheetId) return makeCellError("#REF!");
      return ctx.getCellValue(sheetId, node.row, node.col);
    }

    case "rangeRef": {
      const sheetId = node.sheet
        ? ctx.resolveSheetId(node.sheet)
        : ctx.currentSheetId;
      if (!sheetId) return makeCellError("#REF!");

      const bounds = ctx.getSheetUsedBounds(sheetId);
      const startRow = node.startRow ?? 0;
      const endRow = node.endRow ?? Math.max(startRow, bounds.maxRow);
      const startCol = node.startCol ?? 0;
      const endCol = node.endCol ?? Math.max(startCol, bounds.maxCol);

      const minR = Math.min(startRow, endRow);
      const maxR = Math.max(startRow, endRow);
      const minC = Math.min(startCol, endCol);
      const maxC = Math.max(startCol, endCol);

      const cellCount = (maxR - minR + 1) * (maxC - minC + 1);
      if (cellCount > MAX_RANGE_CELLS) {
        return makeCellError("#NUM!", "Range exceeds maximum size");
      }

      const matrix: EvaluatedValue[][] = [];
      for (let r = minR; r <= maxR; r++) {
        const rowVals: EvaluatedValue[] = [];
        for (let c = minC; c <= maxC; c++) {
          rowVals.push(ctx.getCellValue(sheetId, r, c));
        }
        matrix.push(rowVals);
      }
      return matrix;
    }

    case "unary": {
      const val = asScalar(evaluateArg(node.operand, ctx));
      if (isCellError(val)) return val;
      const n = toNumber(val);
      if (n === null) return makeCellError("#VALUE!");
      if (node.op === "+") return n;
      if (node.op === "-") return -n;
      return n / 100;
    }

    case "binary": {
      const left = asScalar(evaluateArg(node.left, ctx));
      if (isCellError(left)) return left;
      const right = asScalar(evaluateArg(node.right, ctx));
      if (isCellError(right)) return right;

      if (node.op === "&") {
        return toText(left) + toText(right);
      }

      if (
        node.op === "=" ||
        node.op === "<>" ||
        node.op === "!=" ||
        node.op === "<" ||
        node.op === "<=" ||
        node.op === ">" ||
        node.op === ">="
      ) {
        const cmp = compareValues(left, right);
        switch (node.op) {
          case "=":
            return cmp === 0;
          case "<>":
          case "!=":
            return cmp !== 0;
          case "<":
            return cmp < 0;
          case "<=":
            return cmp <= 0;
          case ">":
            return cmp > 0;
          case ">=":
            return cmp >= 0;
        }
      }

      const ln = toNumber(left);
      const rn = toNumber(right);
      if (ln === null || rn === null) return makeCellError("#VALUE!");

      switch (node.op) {
        case "+":
          return ln + rn;
        case "-":
          return ln - rn;
        case "*":
          return ln * rn;
        case "/":
          if (rn === 0) return makeCellError("#DIV/0!");
          return ln / rn;
        case "^": {
          const res = ln ** rn;
          return Number.isFinite(res) ? res : makeCellError("#NUM!");
        }
        default:
          return makeCellError("#ERROR!");
      }
    }

    case "call":
      return evaluateCall(node.name, node.args, ctx);
  }
}

function evaluateCall(
  name: string,
  argNodes: FormulaNode[],
  ctx: FormulaEvalContext,
): EvaluatedValue {
  // Short-circuit special forms so inactive branches never trigger errors.
  if (name === "IF") {
    if (argNodes.length < 2) return makeCellError("#VALUE!");
    const cond = evaluateNode(argNodes[0]!, ctx);
    if (isCellError(cond)) return cond;
    const b = toBoolean(cond);
    if (b === null) return makeCellError("#VALUE!");
    if (b) return evaluateNode(argNodes[1]!, ctx);
    return argNodes[2] ? evaluateNode(argNodes[2], ctx) : false;
  }

  if (name === "IFS") {
    if (argNodes.length < 2 || argNodes.length % 2 !== 0) {
      return makeCellError("#VALUE!");
    }
    for (let i = 0; i < argNodes.length; i += 2) {
      const cond = evaluateNode(argNodes[i]!, ctx);
      if (isCellError(cond)) return cond;
      const b = toBoolean(cond);
      if (b === null) return makeCellError("#VALUE!");
      if (b) return evaluateNode(argNodes[i + 1]!, ctx);
    }
    return makeCellError("#N/A");
  }

  if (name === "IFERROR") {
    if (argNodes.length < 2) return makeCellError("#VALUE!");
    const primary = evaluateNode(argNodes[0]!, ctx);
    return isCellError(primary) ? evaluateNode(argNodes[1]!, ctx) : primary;
  }

  if (name === "IFNA") {
    if (argNodes.length < 2) return makeCellError("#VALUE!");
    const primary = evaluateNode(argNodes[0]!, ctx);
    return isCellError(primary) && primary.code === "#N/A"
      ? evaluateNode(argNodes[1]!, ctx)
      : primary;
  }

  if (name === "SWITCH") {
    if (argNodes.length < 3) return makeCellError("#VALUE!");
    const expr = evaluateNode(argNodes[0]!, ctx);
    if (isCellError(expr)) return expr;
    let i = 1;
    while (i + 1 < argNodes.length) {
      const matchVal = evaluateNode(argNodes[i]!, ctx);
      if (isCellError(matchVal)) return matchVal;
      if (compareValues(expr, matchVal) === 0) {
        return evaluateNode(argNodes[i + 1]!, ctx);
      }
      i += 2;
    }
    if (i < argNodes.length) {
      return evaluateNode(argNodes[i]!, ctx);
    }
    return makeCellError("#N/A");
  }

  if (name === "FX") {
    if (argNodes.length < 2 || argNodes.length > 3) {
      return makeCellError("#VALUE!", "FX expects (from, to, [amount])");
    }
    const rawFrom = evaluateNode(argNodes[0]!, ctx);
    if (isCellError(rawFrom)) return rawFrom;
    const rawTo = evaluateNode(argNodes[1]!, ctx);
    if (isCellError(rawTo)) return rawTo;
    const from = toText(rawFrom).trim().toUpperCase();
    const to = toText(rawTo).trim().toUpperCase();
    if (!/^[A-Z0-9]{2,10}$/.test(from) || !/^[A-Z0-9]{2,10}$/.test(to)) {
      return makeCellError("#VALUE!", "Invalid currency code");
    }
    let amount = 1;
    if (argNodes.length === 3) {
      const rawAmt = evaluateNode(argNodes[2]!, ctx);
      if (isCellError(rawAmt)) return rawAmt;
      const num = toNumber(rawAmt);
      if (num === null) return makeCellError("#VALUE!");
      amount = num;
    }
    if (from === to) return amount;
    const rate = ctx.getExchangeRate?.(from, to) ?? null;
    if (rate === null || !Number.isFinite(rate) || rate <= 0) {
      return makeCellError("#N/A", `Exchange rate unavailable for ${from}/${to}`);
    }
    return amount * rate;
  }

  const fn = BUILTIN_FUNCTIONS.get(name);
  if (!fn) {
    return makeCellError("#NAME?", `Unknown function: ${name}`);
  }

  const evaluatedArgs = argNodes.map((argNode) => evaluateArg(argNode, ctx));
  // Preserve matrix arguments for aggregation/lookup functions; pass scalars directly.
  return fn(
    evaluatedArgs.map((a) => (isMatrix(a) ? a : a)),
  );
}
