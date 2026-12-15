import { resolveEffectiveFormat } from "../../format/formatter";
import { parseCellInput, type ParseInputOptions } from "../../format/parser";
import type { CellRefKey } from "../../formula/graph";
import type { CellDelta } from "../../history/history";
import { normalizeRange } from "../../model/address";
import {
  cleanCellData,
  cleanCellStyle,
  getCell,
  getColumnMeta,
  setCell,
} from "../../model/document";
import type {
  BorderEdge,
  BorderStyleKind,
  CellBorders,
  CellFormat,
  CellRange,
  CellStyle,
  ColorValue,
} from "../../model/types";
import type { StoreContext } from "../context";
import type { BorderPreset } from "../types";
import { cellsEqual, cloneCell } from "./helpers";

export function setCellRaw(
  ctx: StoreContext,
  row: number,
  col: number,
  rawInput: string,
  parseOpts?: ParseInputOptions,
): void {
  const sheet = ctx.getActiveSheet();
  const beforeSel = ctx.captureSelection();
  const prev = cloneCell(getCell(sheet, row, col));
  const parsed = parseCellInput(rawInput, parseOpts);

  let nextStyle = prev?.s ? { ...prev.s } : undefined;
  const colMeta = getColumnMeta(sheet, col);
  if (
    parsed.inferredFormat &&
    !nextStyle?.format &&
    !colMeta?.format
  ) {
    nextStyle = { ...(nextStyle ?? {}), format: parsed.inferredFormat };
  }

  const next = cleanCellData({
    v: parsed.v,
    f: parsed.f,
    s: nextStyle,
  });

  if (cellsEqual(prev, next)) return;

  setCell(sheet, row, col, next);
  const afterSel = ctx.captureSelection();
  ctx.history.push({
    kind: "cells",
    deltas: [{ sheetId: sheet.id, row, col, before: prev, after: cloneCell(next) }],
    beforeSelection: beforeSel,
    afterSelection: afterSel,
  });
  ctx.markDirty();
  const affected = ctx.engine.invalidateCells(ctx.getWorkbook(), [
    { sheetId: sheet.id, row, col },
  ]);
  ctx.emit({ type: "cells", affectedCells: affected });
}

export function clearRange(
  ctx: StoreContext,
  range?: CellRange,
  opts?: { clearStyles?: boolean },
): void {
  const sheet = ctx.getActiveSheet();
  const norm = normalizeRange(range ?? ctx.getRawSelection());
  const beforeSel = ctx.captureSelection();
  const deltas: CellDelta[] = [];
  const changed: CellRefKey[] = [];

  for (let r = norm.start.row; r <= norm.end.row; r++) {
    for (let c = norm.start.col; c <= norm.end.col; c++) {
      const prev = cloneCell(getCell(sheet, r, c));
      if (!prev) continue;
      const next = opts?.clearStyles
        ? undefined
        : cleanCellData({ s: prev.s });
      if (cellsEqual(prev, next)) continue;
      setCell(sheet, r, c, next);
      deltas.push({
        sheetId: sheet.id,
        row: r,
        col: c,
        before: prev,
        after: cloneCell(next),
      });
      changed.push({ sheetId: sheet.id, row: r, col: c });
    }
  }

  if (deltas.length === 0) return;

  ctx.history.push({
    kind: "cells",
    deltas,
    beforeSelection: beforeSel,
    afterSelection: ctx.captureSelection(),
  });
  ctx.markDirty();
  const affected = ctx.engine.invalidateCells(ctx.getWorkbook(), changed);
  ctx.emit({ type: "cells", affectedCells: affected });
}

export function updateRangeStyle(
  ctx: StoreContext,
  updater: (
    current: CellStyle | undefined,
    row: number,
    col: number,
  ) => CellStyle | undefined,
  range?: CellRange,
): void {
  const sheet = ctx.getActiveSheet();
  const norm = normalizeRange(range ?? ctx.getRawSelection());
  const beforeSel = ctx.captureSelection();
  const deltas: CellDelta[] = [];
  const changed: CellRefKey[] = [];

  for (let r = norm.start.row; r <= norm.end.row; r++) {
    for (let c = norm.start.col; c <= norm.end.col; c++) {
      const prev = cloneCell(getCell(sheet, r, c));
      const nextStyle = cleanCellStyle(
        updater(prev?.s ? { ...prev.s } : undefined, r, c),
      );
      const next = cleanCellData({
        v: prev?.v,
        f: prev?.f,
        s: nextStyle,
      });
      if (cellsEqual(prev, next)) continue;
      setCell(sheet, r, c, next);
      deltas.push({
        sheetId: sheet.id,
        row: r,
        col: c,
        before: prev,
        after: cloneCell(next),
      });
      changed.push({ sheetId: sheet.id, row: r, col: c });
    }
  }

  if (deltas.length === 0) return;

  ctx.history.push({
    kind: "cells",
    deltas,
    beforeSelection: beforeSel,
    afterSelection: ctx.captureSelection(),
  });
  ctx.markDirty();
  ctx.emit({ type: "cells", affectedCells: changed });
}

export function adjustRangeDecimals(
  ctx: StoreContext,
  delta: -1 | 1,
  defaultDecimals: number,
  range?: CellRange,
): void {
  const sheet = ctx.getActiveSheet();
  updateRangeStyle(
    ctx,
    (s, r, c) => {
      const effective = resolveEffectiveFormat(s, getColumnMeta(sheet, c));
      const fmtType = effective?.type ?? "auto";
      if (fmtType === "date" || fmtType === "text") {
        return s;
      }
      let cur: number;
      if (effective?.decimals !== undefined) {
        cur = effective.decimals;
      } else if (fmtType === "percent") {
        cur = 1;
      } else if (fmtType === "currency" || fmtType === "number") {
        cur = defaultDecimals;
      } else {
        const val = ctx.getEvaluatedValue(r, c, sheet);
        if (typeof val === "number" && Number.isFinite(val)) {
          const norm = Number(val.toFixed(6)).toString();
          const dot = norm.indexOf(".");
          cur = dot >= 0 ? norm.length - dot - 1 : 0;
        } else {
          cur = defaultDecimals;
        }
      }
      const next = delta < 0 ? Math.max(0, cur - 1) : Math.min(6, cur + 1);
      const base: CellFormat = effective ? { ...effective } : { type: "auto" };
      return { ...(s ?? {}), format: { ...base, decimals: next } };
    },
    range,
  );
}

export function applyRangeBorders(
  ctx: StoreContext,
  preset: BorderPreset,
  style: BorderStyleKind,
  color?: ColorValue,
  range?: CellRange,
): void {
  const sheet = ctx.getActiveSheet();
  const norm = normalizeRange(range ?? ctx.getRawSelection());
  const beforeSel = ctx.captureSelection();
  const deltas: CellDelta[] = [];
  const changed: CellRefKey[] = [];
  const edge: BorderEdge = color ? { style, color } : { style };

  for (let r = norm.start.row; r <= norm.end.row; r++) {
    for (let c = norm.start.col; c <= norm.end.col; c++) {
      const prev = cloneCell(getCell(sheet, r, c));
      const curBorders: CellBorders = prev?.s?.borders
        ? { ...prev.s.borders }
        : {};
      let nextBorders: CellBorders | undefined = curBorders;

      if (preset === "clear") {
        nextBorders = undefined;
      } else {
        const isTop = r === norm.start.row;
        const isBottom = r === norm.end.row;
        const isLeft = c === norm.start.col;
        const isRight = c === norm.end.col;

        if (preset === "all") {
          curBorders.top = { ...edge };
          curBorders.right = { ...edge };
          curBorders.bottom = { ...edge };
          curBorders.left = { ...edge };
        } else if (preset === "outer") {
          if (isTop) curBorders.top = { ...edge };
          if (isBottom) curBorders.bottom = { ...edge };
          if (isLeft) curBorders.left = { ...edge };
          if (isRight) curBorders.right = { ...edge };
        } else if (preset === "inner") {
          if (!isTop) curBorders.top = { ...edge };
          if (!isBottom) curBorders.bottom = { ...edge };
          if (!isLeft) curBorders.left = { ...edge };
          if (!isRight) curBorders.right = { ...edge };
        } else if (preset === "horizontal") {
          if (!isTop) curBorders.top = { ...edge };
          if (!isBottom) curBorders.bottom = { ...edge };
        } else if (preset === "vertical") {
          if (!isLeft) curBorders.left = { ...edge };
          if (!isRight) curBorders.right = { ...edge };
        } else if (preset === "top" && isTop) {
          curBorders.top = { ...edge };
        } else if (preset === "bottom" && isBottom) {
          curBorders.bottom = { ...edge };
        } else if (preset === "left" && isLeft) {
          curBorders.left = { ...edge };
        } else if (preset === "right" && isRight) {
          curBorders.right = { ...edge };
        }
      }

      const baseStyle = prev?.s ? { ...prev.s } : {};
      if (nextBorders) baseStyle.borders = nextBorders;
      else delete baseStyle.borders;
      const nextStyle = cleanCellStyle(baseStyle);
      const next = cleanCellData({
        v: prev?.v,
        f: prev?.f,
        s: nextStyle,
      });
      if (cellsEqual(prev, next)) continue;
      setCell(sheet, r, c, next);
      deltas.push({
        sheetId: sheet.id,
        row: r,
        col: c,
        before: prev,
        after: cloneCell(next),
      });
      changed.push({ sheetId: sheet.id, row: r, col: c });
    }
  }

  if (deltas.length === 0) return;
  ctx.history.push({
    kind: "cells",
    deltas,
    beforeSelection: beforeSel,
    afterSelection: ctx.captureSelection(),
  });
  ctx.markDirty();
  ctx.emit({ type: "cells", affectedCells: changed });
}
