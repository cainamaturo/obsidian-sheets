import { normalizeRange } from "../../model/address";
import { cleanCellData, getCell, setCell } from "../../model/document";
import {
  crossesFrozenSeam,
  expandRangeForMerges,
  parseSheetMerges,
  rangesOverlap,
  serializeSheetMerges,
} from "../../model/merges";
import type { CellRange, SheetData } from "../../model/types";
import type { StoreContext } from "../context";
import type { MergeMode } from "../types";
import { cloneCell } from "./helpers";

export function setSheetMerges(sheet: SheetData, merges: CellRange[]): void {
  const ser = serializeSheetMerges(merges);
  if (ser) sheet.merges = ser;
  else delete sheet.merges;
}

export function remapSheetMerges(
  sheet: SheetData,
  fn: (merges: CellRange[]) => CellRange[],
): void {
  if (sheet.merges && sheet.merges.length > 0) {
    setSheetMerges(sheet, fn(parseSheetMerges(sheet)));
  }
}

export function computeMergeTargets(
  sheet: SheetData,
  selection: CellRange,
  mode: MergeMode,
  range?: CellRange,
): { norm: CellRange; existing: CellRange[]; targets: CellRange[] } | "noop" | "frozen-seam" {
  const existing = parseSheetMerges(sheet);
  const norm = expandRangeForMerges(existing, range ?? selection);

  const targets: CellRange[] = [];
  if (mode === "all") {
    if (norm.start.row === norm.end.row && norm.start.col === norm.end.col) {
      return "noop";
    }
    targets.push(norm);
  } else if (mode === "horizontal") {
    if (norm.start.col === norm.end.col) return "noop";
    for (let r = norm.start.row; r <= norm.end.row; r++) {
      targets.push({
        start: { row: r, col: norm.start.col },
        end: { row: r, col: norm.end.col },
      });
    }
  } else {
    if (norm.start.row === norm.end.row) return "noop";
    for (let c = norm.start.col; c <= norm.end.col; c++) {
      targets.push({
        start: { row: norm.start.row, col: c },
        end: { row: norm.end.row, col: c },
      });
    }
  }

  for (const m of targets) {
    if (crossesFrozenSeam(m, sheet.frozenRows, sheet.frozenCols)) {
      return "frozen-seam";
    }
  }

  return { norm, existing, targets };
}

export function checkMergeRange(
  ctx: StoreContext,
  mode: MergeMode = "all",
  range?: CellRange,
): "ok" | "noop" | "frozen-seam" | "would-discard" {
  const sheet = ctx.getActiveSheet();
  const plan = computeMergeTargets(sheet, ctx.getRawSelection(), mode, range);
  if (typeof plan === "string") return plan;

  for (const m of plan.targets) {
    let populated = 0;
    for (let r = m.start.row; r <= m.end.row; r++) {
      for (let c = m.start.col; c <= m.end.col; c++) {
        const cell = getCell(sheet, r, c);
        if (cell && (cell.v !== undefined || cell.f !== undefined)) {
          populated++;
          if (populated >= 2) return "would-discard";
        }
      }
    }
  }
  return "ok";
}

export function mergeRange(
  ctx: StoreContext,
  mode: MergeMode = "all",
  range?: CellRange,
): "ok" | "noop" | "frozen-seam" {
  const sheet = ctx.getActiveSheet();
  const plan = computeMergeTargets(sheet, ctx.getRawSelection(), mode, range);
  if (typeof plan === "string") return plan;

  const { norm, existing, targets } = plan;
  ctx.runStructuralMutation(() => {
    const kept = existing.filter(
      (m) => !targets.some((nm) => rangesOverlap(m, nm)),
    );
    for (const m of targets) {
      // Keep top-left value/formula; if anchor is empty, lift first non-empty covered cell
      let anchorCell = cloneCell(getCell(sheet, m.start.row, m.start.col));
      for (let r = m.start.row; r <= m.end.row; r++) {
        for (let c = m.start.col; c <= m.end.col; c++) {
          if (r === m.start.row && c === m.start.col) continue;
          const covered = getCell(sheet, r, c);
          if (
            (!anchorCell || (anchorCell.v === undefined && anchorCell.f === undefined)) &&
            covered &&
            (covered.v !== undefined || covered.f !== undefined)
          ) {
            anchorCell = cleanCellData({
              v: covered.v,
              f: covered.f,
              s: anchorCell?.s ?? covered.s,
            });
          }
          setCell(sheet, r, c, undefined);
        }
      }
      setCell(sheet, m.start.row, m.start.col, anchorCell);
      kept.push(m);
    }

    setSheetMerges(sheet, kept);
    ctx.setSelectionRaw(
      { ...norm.start },
      { start: { ...norm.start }, end: { ...norm.end } },
    );
  });
  return "ok";
}

export function unmergeRange(ctx: StoreContext, range?: CellRange): boolean {
  const sheet = ctx.getActiveSheet();
  const existing = parseSheetMerges(sheet);
  if (existing.length === 0) return false;
  const norm = normalizeRange(range ?? ctx.getRawSelection());
  const kept = existing.filter((m) => !rangesOverlap(m, norm));
  if (kept.length === existing.length) return false;

  ctx.runStructuralMutation(() => {
    setSheetMerges(sheet, kept);
  });
  return true;
}
