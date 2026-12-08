import { colIndexToLabel, MAX_COLS, MAX_ROWS } from "../model/address";
import type { CellRange } from "../model/types";
import { parseFormula, parseRefAtom, type FormulaNode } from "./parser";
import { tokenizeFormula } from "./tokenizer";

export interface FormulaReferenceHighlight {
  sheet?: string;
  range: CellRange;
  colorIndex: number;
}

/**
 * Tolerant reference extractor for live highlighting while a user is mid-edit
 * (e.g. `=SUM(B2:B6 + C4` with unclosed parentheses).
 */
export function extractFormulaReferences(
  formula: string,
  bounds?: { maxRow: number; maxCol: number },
): FormulaReferenceHighlight[] {
  if (!formula.trim().startsWith("=")) return [];
  const { tokens } = tokenizeFormula(formula);
  const out: FormulaReferenceHighlight[] = [];
  const seen = new Map<string, number>();

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (tok.type === "eof") break;

    let sheet: string | undefined;
    let refStart = i;

    // Optional sheet prefix: Sheet2! or 'My Sheet'!
    if (
      (tok.type === "ident" || tok.type === "quotedIdent") &&
      tokens[i + 1]?.type === "bang"
    ) {
      sheet = tok.value;
      refStart = i + 2;
    }

    const first = tokens[refStart];
    if (!first) break;

    // Skip function names like SUM(
    if (first.type === "ident" && tokens[refStart + 1]?.type === "lparen") {
      i = refStart + 2;
      continue;
    }

    if (first.type === "ident" || first.type === "number") {
      const a1 = parseRefAtom(first.value);
      if (a1 && tokens[refStart + 1]?.type === "colon") {
        const second = tokens[refStart + 2];
        const a2 =
          second && (second.type === "ident" || second.type === "number")
            ? parseRefAtom(second.value)
            : null;
        if (a2) {
          const maxR = Math.max(0, bounds?.maxRow ?? 0);
          const maxC = Math.max(0, bounds?.maxCol ?? 0);
          const sr = a1.row ?? 0;
          const er = a2.row ?? Math.max(sr, maxR);
          const sc = a1.col ?? 0;
          const ec = a2.col ?? Math.max(sc, maxC);
          const range: CellRange = {
            start: { row: Math.min(sr, er), col: Math.min(sc, ec) },
            end: { row: Math.max(sr, er), col: Math.max(sc, ec) },
          };
          const key = `${sheet ?? ""}|${range.start.row},${range.start.col}:${range.end.row},${range.end.col}`;
          if (!seen.has(key)) {
            const colorIndex = seen.size % 8;
            seen.set(key, colorIndex);
            out.push({ sheet, range, colorIndex });
          }
          i = refStart + 3;
          continue;
        }
      }

      if (a1 && a1.row !== null && a1.col !== null) {
        const range: CellRange = {
          start: { row: a1.row, col: a1.col },
          end: { row: a1.row, col: a1.col },
        };
        const key = `${sheet ?? ""}|${a1.row},${a1.col}`;
        if (!seen.has(key)) {
          const colorIndex = seen.size % 8;
          seen.set(key, colorIndex);
          out.push({ sheet, range, colorIndex });
        }
        i = refStart + 1;
        continue;
      }
    }

    i++;
  }

  return out;
}

export type StructuralChange =
  | { kind: "insert-rows"; sheetName: string; atRow: number; count: number }
  | { kind: "delete-rows"; sheetName: string; atRow: number; count: number }
  | { kind: "insert-cols"; sheetName: string; atCol: number; count: number }
  | { kind: "delete-cols"; sheetName: string; atCol: number; count: number }
  | {
      kind: "move-rows";
      sheetName: string;
      fromStart: number;
      count: number;
      toIndex: number;
    }
  | {
      kind: "move-cols";
      sheetName: string;
      fromStart: number;
      count: number;
      toIndex: number;
    }
  | { kind: "rename-sheet"; oldName: string; newName: string };

/**
 * Remaps a 0-based index when moving `[fromStart .. fromStart + count - 1]`
 * to insertion boundary `toIndex` (expressed in pre-move index space).
 */
export function remapIndexOnMove(
  idx: number,
  fromStart: number,
  count: number,
  toIndex: number,
): number {
  const fromEnd = fromStart + count - 1;
  if (toIndex >= fromStart && toIndex <= fromStart + count) {
    return idx;
  }
  if (toIndex < fromStart) {
    if (idx >= fromStart && idx <= fromEnd) return toIndex + (idx - fromStart);
    if (idx >= toIndex && idx < fromStart) return idx + count;
    return idx;
  }
  // Moving forward: toIndex > fromStart + count
  if (idx >= fromStart && idx <= fromEnd) {
    return toIndex - count + (idx - fromStart);
  }
  if (idx > fromEnd && idx < toIndex) {
    return idx - count;
  }
  return idx;
}

/**
 * Shift relative cell/range references in a formula for copy/paste or drag-fill.
 * Absolute anchors ($A$1) stay fixed. Out-of-bounds shifts become #REF!.
 */
export function shiftFormulaReferences(
  formula: string,
  deltaRow: number,
  deltaCol: number,
): string {
  if (deltaRow === 0 && deltaCol === 0) return formula;
  const parsed = parseFormula(formula);
  if (!parsed.ast) return formula;

  const transformed = transformNode(parsed.ast, (node) => {
    if (node.type === "cellRef") {
      const row = node.rowAbs ? node.row : node.row + deltaRow;
      const col = node.colAbs ? node.col : node.col + deltaCol;
      if (row < 0 || row >= MAX_ROWS || col < 0 || col >= MAX_COLS) {
        return { type: "error", code: "#REF!" };
      }
      return { ...node, row, col };
    }
    if (node.type === "rangeRef") {
      const startRow =
        node.startRow === null
          ? null
          : node.startRowAbs
            ? node.startRow
            : node.startRow + deltaRow;
      const endRow =
        node.endRow === null
          ? null
          : node.endRowAbs
            ? node.endRow
            : node.endRow + deltaRow;
      const startCol =
        node.startCol === null
          ? null
          : node.startColAbs
            ? node.startCol
            : node.startCol + deltaCol;
      const endCol =
        node.endCol === null
          ? null
          : node.endColAbs
            ? node.endCol
            : node.endCol + deltaCol;

      if (
        (startRow !== null && (startRow < 0 || startRow >= MAX_ROWS)) ||
        (endRow !== null && (endRow < 0 || endRow >= MAX_ROWS)) ||
        (startCol !== null && (startCol < 0 || startCol >= MAX_COLS)) ||
        (endCol !== null && (endCol < 0 || endCol >= MAX_COLS))
      ) {
        return { type: "error", code: "#REF!" };
      }
      return { ...node, startRow, endRow, startCol, endCol };
    }
    return node;
  });

  return `=${serializeNode(transformed)}`;
}

/**
 * Rewrite formula references after inserting/deleting rows/columns or renaming a sheet.
 */
export function rewriteFormulaForStructuralChange(
  formula: string,
  currentSheetName: string,
  change: StructuralChange,
): string {
  const parsed = parseFormula(formula);
  if (!parsed.ast) return formula;

  const currentLower = currentSheetName.trim().toLowerCase();

  const matchesSheet = (nodeSheet: string | undefined, targetSheet: string): boolean => {
    const effective = (nodeSheet ?? currentSheetName).trim().toLowerCase();
    return effective === targetSheet.trim().toLowerCase();
  };

  let changed = false;

  const transformed = transformNode(parsed.ast, (node) => {
    if (change.kind === "rename-sheet") {
      if (
        (node.type === "cellRef" || node.type === "rangeRef") &&
        node.sheet &&
        node.sheet.trim().toLowerCase() === change.oldName.trim().toLowerCase()
      ) {
        changed = true;
        return { ...node, sheet: change.newName };
      }
      return node;
    }

    if (node.type === "cellRef") {
      if (!matchesSheet(node.sheet, change.sheetName)) return node;
      if (change.kind === "insert-rows" && node.row >= change.atRow) {
        changed = true;
        return { ...node, row: node.row + change.count };
      }
      if (change.kind === "delete-rows") {
        if (node.row >= change.atRow && node.row < change.atRow + change.count) {
          changed = true;
          return { type: "error", code: "#REF!" };
        }
        if (node.row >= change.atRow + change.count) {
          changed = true;
          return { ...node, row: node.row - change.count };
        }
      }
      if (change.kind === "insert-cols" && node.col >= change.atCol) {
        changed = true;
        return { ...node, col: node.col + change.count };
      }
      if (change.kind === "delete-cols") {
        if (node.col >= change.atCol && node.col < change.atCol + change.count) {
          changed = true;
          return { type: "error", code: "#REF!" };
        }
        if (node.col >= change.atCol + change.count) {
          changed = true;
          return { ...node, col: node.col - change.count };
        }
      }
      if (change.kind === "move-rows") {
        const nextRow = remapIndexOnMove(
          node.row,
          change.fromStart,
          change.count,
          change.toIndex,
        );
        if (nextRow !== node.row) {
          changed = true;
          return { ...node, row: nextRow };
        }
      }
      if (change.kind === "move-cols") {
        const nextCol = remapIndexOnMove(
          node.col,
          change.fromStart,
          change.count,
          change.toIndex,
        );
        if (nextCol !== node.col) {
          changed = true;
          return { ...node, col: nextCol };
        }
      }
      return node;
    }

    if (node.type === "rangeRef") {
      if (!matchesSheet(node.sheet, change.sheetName)) return node;

      if (change.kind === "insert-rows") {
        const nextStart =
          node.startRow !== null && node.startRow >= change.atRow
            ? node.startRow + change.count
            : node.startRow;
        const nextEnd =
          node.endRow !== null && node.endRow >= change.atRow
            ? node.endRow + change.count
            : node.endRow;
        if (nextStart !== node.startRow || nextEnd !== node.endRow) {
          changed = true;
          return { ...node, startRow: nextStart, endRow: nextEnd };
        }
      }

      if (change.kind === "delete-rows") {
        const res = adjustIntervalOnDelete(
          node.startRow,
          node.endRow,
          change.atRow,
          change.count,
        );
        if (res === "ref-error") {
          changed = true;
          return { type: "error", code: "#REF!" };
        }
        if (res.start !== node.startRow || res.end !== node.endRow) {
          changed = true;
          return { ...node, startRow: res.start, endRow: res.end };
        }
      }

      if (change.kind === "insert-cols") {
        const nextStart =
          node.startCol !== null && node.startCol >= change.atCol
            ? node.startCol + change.count
            : node.startCol;
        const nextEnd =
          node.endCol !== null && node.endCol >= change.atCol
            ? node.endCol + change.count
            : node.endCol;
        if (nextStart !== node.startCol || nextEnd !== node.endCol) {
          changed = true;
          return { ...node, startCol: nextStart, endCol: nextEnd };
        }
      }

      if (change.kind === "delete-cols") {
        const res = adjustIntervalOnDelete(
          node.startCol,
          node.endCol,
          change.atCol,
          change.count,
        );
        if (res === "ref-error") {
          changed = true;
          return { type: "error", code: "#REF!" };
        }
        if (res.start !== node.startCol || res.end !== node.endCol) {
          changed = true;
          return { ...node, startCol: res.start, endCol: res.end };
        }
      }
      if (change.kind === "move-rows") {
        const nextStart =
          node.startRow !== null
            ? remapIndexOnMove(
                node.startRow,
                change.fromStart,
                change.count,
                change.toIndex,
              )
            : null;
        const nextEnd =
          node.endRow !== null
            ? remapIndexOnMove(
                node.endRow,
                change.fromStart,
                change.count,
                change.toIndex,
              )
            : null;
        if (nextStart !== node.startRow || nextEnd !== node.endRow) {
          changed = true;
          return { ...node, startRow: nextStart, endRow: nextEnd };
        }
      }
      if (change.kind === "move-cols") {
        const nextStart =
          node.startCol !== null
            ? remapIndexOnMove(
                node.startCol,
                change.fromStart,
                change.count,
                change.toIndex,
              )
            : null;
        const nextEnd =
          node.endCol !== null
            ? remapIndexOnMove(
                node.endCol,
                change.fromStart,
                change.count,
                change.toIndex,
              )
            : null;
        if (nextStart !== node.startCol || nextEnd !== node.endCol) {
          changed = true;
          return { ...node, startCol: nextStart, endCol: nextEnd };
        }
      }
      return node;
    }

    // Silence unused variable check if needed
    void currentLower;
    return node;
  });

  return changed ? `=${serializeNode(transformed)}` : formula;
}

function adjustIntervalOnDelete(
  start: number | null,
  end: number | null,
  delAt: number,
  delCount: number,
): { start: number | null; end: number | null } | "ref-error" {
  if (start === null && end === null) return { start, end };
  const delEnd = delAt + delCount - 1;

  if (start !== null && end !== null) {
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    if (delAt <= lo && delEnd >= hi) {
      return "ref-error";
    }
    const newLo =
      lo >= delAt + delCount
        ? lo - delCount
        : lo >= delAt
          ? delAt
          : lo;
    const newHi =
      hi >= delAt + delCount
        ? hi - delCount
        : hi >= delAt
          ? delAt - 1
          : hi;
    return start <= end
      ? { start: newLo, end: newHi }
      : { start: newHi, end: newLo };
  }

  const adjSingle = (val: number | null): number | null => {
    if (val === null) return null;
    if (val >= delAt + delCount) return val - delCount;
    if (val >= delAt) return delAt;
    return val;
  };
  return { start: adjSingle(start), end: adjSingle(end) };
}

function transformNode(
  node: FormulaNode,
  fn: (n: FormulaNode) => FormulaNode,
): FormulaNode {
  switch (node.type) {
    case "unary":
      return fn({ ...node, operand: transformNode(node.operand, fn) });
    case "binary":
      return fn({
        ...node,
        left: transformNode(node.left, fn),
        right: transformNode(node.right, fn),
      });
    case "call":
      return fn({
        ...node,
        args: node.args.map((a) => transformNode(a, fn)),
      });
    default:
      return fn(node);
  }
}

function formatSheetPrefix(sheet: string | undefined): string {
  if (!sheet) return "";
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet)) {
    return `${sheet}!`;
  }
  return `'${sheet.replace(/'/g, "''")}'!`;
}

function formatRefPart(
  col: number | null,
  row: number | null,
  colAbs: boolean,
  rowAbs: boolean,
): string {
  const c = col !== null ? `${colAbs ? "$" : ""}${colIndexToLabel(col)}` : "";
  const r = row !== null ? `${rowAbs ? "$" : ""}${row + 1}` : "";
  return `${c}${r}`;
}

export function serializeNode(node: FormulaNode, parentPrec = 0): string {
  switch (node.type) {
    case "number":
      return String(node.value);
    case "string":
      return `"${node.value.replace(/"/g, '""')}"`;
    case "boolean":
      return node.value ? "TRUE" : "FALSE";
    case "error":
      return node.code;
    case "cellRef":
      return `${formatSheetPrefix(node.sheet)}${formatRefPart(node.col, node.row, node.colAbs, node.rowAbs)}`;
    case "rangeRef":
      return `${formatSheetPrefix(node.sheet)}${formatRefPart(node.startCol, node.startRow, node.startColAbs, node.startRowAbs)}:${formatRefPart(node.endCol, node.endRow, node.endColAbs, node.endRowAbs)}`;
    case "unary": {
      if (node.op === "%") {
        return `${serializeNode(node.operand, 7)}%`;
      }
      return `${node.op}${serializeNode(node.operand, 6)}`;
    }
    case "binary": {
      const prec = binaryPrecedence(node.op);
      const left = serializeNode(node.left, prec);
      const right = serializeNode(node.right, prec + 1);
      const expr = `${left}${node.op}${right}`;
      return prec < parentPrec ? `(${expr})` : expr;
    }
    case "call":
      return `${node.name}(${node.args.map((a) => serializeNode(a, 0)).join(",")})`;
  }
}

function binaryPrecedence(op: string): number {
  if (op === "^") return 5;
  if (op === "*" || op === "/") return 4;
  if (op === "+" || op === "-") return 3;
  if (op === "&") return 2;
  return 1;
}
