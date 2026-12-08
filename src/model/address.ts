import type { CellCoord, CellRange } from "./types";

export const MAX_ROWS = 100_000;
export const MAX_COLS = 1_000;

const ADDRESS_RE = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,5})$/;

export function colIndexToLabel(col: number): string {
  if (!Number.isInteger(col) || col < 0) {
    throw new RangeError(`Column index out of range: ${col}`);
  }
  let n = col + 1;
  let label = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

export function labelToColIndex(label: string): number {
  const upper = label.toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(upper)) {
    return -1;
  }
  let index = 0;
  for (let i = 0; i < upper.length; i++) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  const zeroBased = index - 1;
  return zeroBased >= 0 && zeroBased < MAX_COLS ? zeroBased : -1;
}

export function coordToAddress(row: number, col: number): string {
  if (!Number.isInteger(row) || row < 0 || row >= MAX_ROWS) {
    throw new RangeError(`Row index out of range: ${row}`);
  }
  if (!Number.isInteger(col) || col < 0 || col >= MAX_COLS) {
    throw new RangeError(`Column index out of range: ${col}`);
  }
  return `${colIndexToLabel(col)}${row + 1}`;
}

export function addressToCoord(address: string): CellCoord | null {
  const match = ADDRESS_RE.exec(address.trim());
  if (!match) return null;
  const colLabel = match[1];
  const rowStr = match[2];
  if (!colLabel || !rowStr) return null;
  const col = labelToColIndex(colLabel);
  if (col < 0) return null;
  const row = Number.parseInt(rowStr, 10) - 1;
  if (!Number.isInteger(row) || row < 0 || row >= MAX_ROWS) return null;
  return { row, col };
}

export function normalizeRange(range: CellRange): CellRange {
  return {
    start: {
      row: Math.min(range.start.row, range.end.row),
      col: Math.min(range.start.col, range.end.col),
    },
    end: {
      row: Math.max(range.start.row, range.end.row),
      col: Math.max(range.start.col, range.end.col),
    },
  };
}

export function parseRangeAddress(input: string): CellRange | null {
  const trimmed = input.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx === -1) {
    const coord = addressToCoord(trimmed);
    return coord ? { start: coord, end: { ...coord } } : null;
  }
  const start = addressToCoord(trimmed.slice(0, colonIdx));
  const end = addressToCoord(trimmed.slice(colonIdx + 1));
  if (!start || !end) return null;
  return normalizeRange({ start, end });
}

export function formatRangeAddress(range: CellRange): string {
  const norm = normalizeRange(range);
  const startAddr = coordToAddress(norm.start.row, norm.start.col);
  if (norm.start.row === norm.end.row && norm.start.col === norm.end.col) {
    return startAddr;
  }
  return `${startAddr}:${coordToAddress(norm.end.row, norm.end.col)}`;
}

export function isCoordInRange(coord: CellCoord, range: CellRange): boolean {
  const norm = normalizeRange(range);
  return (
    coord.row >= norm.start.row &&
    coord.row <= norm.end.row &&
    coord.col >= norm.start.col &&
    coord.col <= norm.end.col
  );
}

export function compareAddresses(a: string, b: string): number {
  const ca = addressToCoord(a);
  const cb = addressToCoord(b);
  if (!ca && !cb) return a.localeCompare(b);
  if (!ca) return 1;
  if (!cb) return -1;
  if (ca.row !== cb.row) return ca.row - cb.row;
  return ca.col - cb.col;
}
