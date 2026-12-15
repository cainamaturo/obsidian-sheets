import {
  coordToAddress,
  normalizeRange,
  parseRangeAddress,
} from "./address";
import { remapIndexOnMove } from "../formula/refs";
import type { CellRange, SheetData } from "./types";

export function formatMergeRange(range: CellRange): string {
  const n = normalizeRange(range);
  return `${coordToAddress(n.start.row, n.start.col)}:${coordToAddress(n.end.row, n.end.col)}`;
}

export function isSingleCellRange(range: CellRange): boolean {
  const n = normalizeRange(range);
  return n.start.row === n.end.row && n.start.col === n.end.col;
}

export function rangesOverlap(a: CellRange, b: CellRange): boolean {
  return (
    a.start.row <= b.end.row &&
    a.end.row >= b.start.row &&
    a.start.col <= b.end.col &&
    a.end.col >= b.start.col
  );
}

interface MergeCacheEntry {
  src: string[] | undefined;
  rows: number;
  cols: number;
  parsed: CellRange[];
  cellMap: Map<string, CellRange>;
}

const EMPTY_MERGE_MAP = new Map<string, CellRange>();
const mergeCache = new WeakMap<SheetData, MergeCacheEntry>();

function getMergeCacheEntry(sheet: SheetData): MergeCacheEntry {
  const existing = mergeCache.get(sheet);
  if (
    existing &&
    existing.src === sheet.merges &&
    existing.rows === sheet.rowCount &&
    existing.cols === sheet.colCount
  ) {
    return existing;
  }

  if (!sheet.merges || sheet.merges.length === 0) {
    const empty: MergeCacheEntry = {
      src: sheet.merges,
      rows: sheet.rowCount,
      cols: sheet.colCount,
      parsed: [],
      cellMap: EMPTY_MERGE_MAP,
    };
    mergeCache.set(sheet, empty);
    return empty;
  }

  const parsed: CellRange[] = [];
  const cellMap = new Map<string, CellRange>();
  for (const raw of sheet.merges) {
    const p = parseRangeAddress(raw);
    if (!p) continue;
    const n = normalizeRange(p);
    if (n.start.row === n.end.row && n.start.col === n.end.col) continue;
    if (n.end.row >= sheet.rowCount || n.end.col >= sheet.colCount) continue;
    parsed.push(n);
    for (let r = n.start.row; r <= n.end.row; r++) {
      for (let c = n.start.col; c <= n.end.col; c++) {
        cellMap.set(`${r},${c}`, n);
      }
    }
  }

  const entry: MergeCacheEntry = {
    src: sheet.merges,
    rows: sheet.rowCount,
    cols: sheet.colCount,
    parsed,
    cellMap,
  };
  mergeCache.set(sheet, entry);
  return entry;
}

export function parseSheetMerges(sheet: SheetData): CellRange[] {
  return getMergeCacheEntry(sheet).parsed;
}

export function getCachedMergeAt(
  sheet: SheetData,
  row: number,
  col: number,
): CellRange | undefined {
  return getMergeCacheEntry(sheet).cellMap.get(`${row},${col}`);
}

export function serializeSheetMerges(merges: CellRange[]): string[] | undefined {
  const valid: CellRange[] = [];
  for (const m of merges) {
    const n = normalizeRange(m);
    if (n.start.row === n.end.row && n.start.col === n.end.col) continue;
    if (valid.some((existing) => rangesOverlap(existing, n))) continue;
    valid.push(n);
  }
  if (valid.length === 0) return undefined;
  valid.sort((a, b) =>
    a.start.row !== b.start.row
      ? a.start.row - b.start.row
      : a.start.col - b.start.col,
  );
  return valid.map(formatMergeRange);
}

export function findMergeAt(
  merges: readonly CellRange[],
  row: number,
  col: number,
): CellRange | undefined {
  for (const m of merges) {
    if (
      row >= m.start.row &&
      row <= m.end.row &&
      col >= m.start.col &&
      col <= m.end.col
    ) {
      return m;
    }
  }
  return undefined;
}

/**
 * Expands a selection rectangle until no merge is partially intersected.
 */
export function expandRangeForMerges(
  merges: readonly CellRange[],
  range: CellRange,
): CellRange {
  if (merges.length === 0) return normalizeRange(range);
  let cur = normalizeRange(range);
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of merges) {
      if (!rangesOverlap(cur, m)) continue;
      const sr = Math.min(cur.start.row, m.start.row);
      const er = Math.max(cur.end.row, m.end.row);
      const sc = Math.min(cur.start.col, m.start.col);
      const ec = Math.max(cur.end.col, m.end.col);
      if (
        sr !== cur.start.row ||
        er !== cur.end.row ||
        sc !== cur.start.col ||
        ec !== cur.end.col
      ) {
        cur = { start: { row: sr, col: sc }, end: { row: er, col: ec } };
        changed = true;
      }
    }
  }
  return cur;
}

export function crossesFrozenSeam(
  range: CellRange,
  frozenRows = 0,
  frozenCols = 0,
): boolean {
  const n = normalizeRange(range);
  if (frozenRows > 0 && n.start.row < frozenRows && n.end.row >= frozenRows) {
    return true;
  }
  if (frozenCols > 0 && n.start.col < frozenCols && n.end.col >= frozenCols) {
    return true;
  }
  return false;
}

type Axis = "row" | "col";

function remapMergesOnInsert(
  merges: readonly CellRange[],
  axis: Axis,
  at: number,
  count: number,
): CellRange[] {
  return merges.map((m) => {
    if (m.end[axis] < at) return m;
    const start = m.start[axis] >= at ? { ...m.start, [axis]: m.start[axis] + count } : { ...m.start };
    const end = { ...m.end, [axis]: m.end[axis] + count };
    return { start, end };
  });
}

function remapMergesOnDelete(
  merges: readonly CellRange[],
  axis: Axis,
  at: number,
  count: number,
): CellRange[] {
  const delEnd = at + count - 1;
  const out: CellRange[] = [];
  for (const m of merges) {
    if (m.end[axis] < at) {
      out.push(m);
    } else if (m.start[axis] > delEnd) {
      out.push({
        start: { ...m.start, [axis]: m.start[axis] - count },
        end: { ...m.end, [axis]: m.end[axis] - count },
      });
    } else {
      const removed = Math.min(m.end[axis], delEnd) - Math.max(m.start[axis], at) + 1;
      const newStart = m.start[axis] >= at ? at : m.start[axis];
      const newSpan = m.end[axis] - m.start[axis] + 1 - removed;
      if (newSpan <= 0) continue;
      const next: CellRange = {
        start: { ...m.start, [axis]: newStart },
        end: { ...m.end, [axis]: newStart + newSpan - 1 },
      };
      if (!isSingleCellRange(next)) out.push(next);
    }
  }
  return out;
}

function remapMergesOnMove(
  merges: readonly CellRange[],
  axis: Axis,
  fromStart: number,
  count: number,
  toIndex: number,
): CellRange[] {
  const out: CellRange[] = [];
  for (const m of merges) {
    const newStart = remapIndexOnMove(m.start[axis], fromStart, count, toIndex);
    const newEnd = remapIndexOnMove(m.end[axis], fromStart, count, toIndex);
    // Keep merge only if all spanned indices moved contiguously without splitting
    if (newEnd - newStart === m.end[axis] - m.start[axis]) {
      out.push({
        start: { ...m.start, [axis]: newStart },
        end: { ...m.end, [axis]: newEnd },
      });
    }
  }
  return out;
}

export const remapMergesOnInsertRows = (merges: readonly CellRange[], atRow: number, count: number): CellRange[] =>
  remapMergesOnInsert(merges, "row", atRow, count);

export const remapMergesOnDeleteRows = (merges: readonly CellRange[], atRow: number, count: number): CellRange[] =>
  remapMergesOnDelete(merges, "row", atRow, count);

export const remapMergesOnInsertCols = (merges: readonly CellRange[], atCol: number, count: number): CellRange[] =>
  remapMergesOnInsert(merges, "col", atCol, count);

export const remapMergesOnDeleteCols = (merges: readonly CellRange[], atCol: number, count: number): CellRange[] =>
  remapMergesOnDelete(merges, "col", atCol, count);

export const remapMergesOnMoveRows = (merges: readonly CellRange[], fromStart: number, count: number, toIndex: number): CellRange[] =>
  remapMergesOnMove(merges, "row", fromStart, count, toIndex);

export const remapMergesOnMoveCols = (merges: readonly CellRange[], fromStart: number, count: number, toIndex: number): CellRange[] =>
  remapMergesOnMove(merges, "col", fromStart, count, toIndex);

export function clampMergesToGrid(
  merges: readonly CellRange[],
  rowCount: number,
  colCount: number,
): CellRange[] {
  const out: CellRange[] = [];
  for (const m of merges) {
    if (m.start.row >= rowCount || m.start.col >= colCount) continue;
    const next: CellRange = {
      start: { ...m.start },
      end: {
        row: Math.min(m.end.row, rowCount - 1),
        col: Math.min(m.end.col, colCount - 1),
      },
    };
    if (!isSingleCellRange(next)) out.push(next);
  }
  return out;
}
