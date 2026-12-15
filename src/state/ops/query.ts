import {
  formatCellValue,
  resolveEffectiveFormat,
  type FormatOptions,
} from "../../format/formatter";
import { addressToCoord, normalizeRange } from "../../model/address";
import { getColumnMeta } from "../../model/document";
import { isCellError, type CellCoord } from "../../model/types";
import type { StoreContext } from "../context";
import type { SelectionSummary } from "../types";

export function getSelectionSummary(ctx: StoreContext): SelectionSummary {
  const sheet = ctx.getActiveSheet();
  const norm = normalizeRange(ctx.getRawSelection());
  let count = 0;
  let numericCount = 0;
  let sum = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  // Fast path for huge selections: iterate sparse cells inside bounds
  const area =
    (norm.end.row - norm.start.row + 1) * (norm.end.col - norm.start.col + 1);
  if (area > 2000) {
    for (const addr of Object.keys(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (
        !coord ||
        coord.row < norm.start.row ||
        coord.row > norm.end.row ||
        coord.col < norm.start.col ||
        coord.col > norm.end.col
      ) {
        continue;
      }
      const val = ctx.engine.getValue(sheet, coord.row, coord.col);
      if (val !== null && val !== "") count++;
      if (typeof val === "number" && Number.isFinite(val)) {
        numericCount++;
        sum += val;
        if (val < min) min = val;
        if (val > max) max = val;
      }
    }
  } else {
    for (let r = norm.start.row; r <= norm.end.row; r++) {
      for (let c = norm.start.col; c <= norm.end.col; c++) {
        const val = ctx.engine.getValue(sheet, r, c);
        if (val !== null && val !== "") count++;
        if (typeof val === "number" && Number.isFinite(val)) {
          numericCount++;
          sum += val;
          if (val < min) min = val;
          if (val > max) max = val;
        }
      }
    }
  }

  return {
    count,
    numericCount,
    sum,
    average: numericCount > 0 ? sum / numericCount : 0,
    min: numericCount > 0 ? min : 0,
    max: numericCount > 0 ? max : 0,
  };
}

export function findMatches(
  ctx: StoreContext,
  query: string,
  formatOptions?: FormatOptions,
): CellCoord[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const sheet = ctx.getActiveSheet();
  const matches: CellCoord[] = [];

  for (const [addr, cell] of Object.entries(sheet.cells)) {
    const coord = addressToCoord(addr);
    if (!coord) continue;
    const val = ctx.engine.getValue(sheet, coord.row, coord.col);
    const fmt = resolveEffectiveFormat(cell.s, getColumnMeta(sheet, coord.col));
    const display = isCellError(val)
      ? val.code
      : formatCellValue(val, fmt, formatOptions);
    if (
      display.toLowerCase().includes(needle) ||
      (cell.f && cell.f.toLowerCase().includes(needle))
    ) {
      matches.push(coord);
    }
  }

  matches.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));
  return matches;
}
