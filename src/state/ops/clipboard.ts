import { parseCellInput } from "../../format/parser";
import type { CellRefKey } from "../../formula/graph";
import { shiftFormulaReferences } from "../../formula/refs";
import type { CellDelta } from "../../history/history";
import { MAX_COLS, MAX_ROWS, normalizeRange } from "../../model/address";
import {
  cleanCellData,
  getCell,
  getColumnMeta,
  setCell,
} from "../../model/document";
import type { CellCoord, CellData, CellRange } from "../../model/types";
import type { StoreContext } from "../context";
import type { InternalClipboardBlock } from "../types";
import { cellsEqual, clamp, cloneCell, detectNumericStep, mod } from "./helpers";

export function copyRange(
  ctx: StoreContext,
  range?: CellRange,
): InternalClipboardBlock {
  const sheet = ctx.getActiveSheet();
  const norm = normalizeRange(range ?? ctx.getRawSelection());
  const rows = norm.end.row - norm.start.row + 1;
  const cols = norm.end.col - norm.start.col + 1;
  const cells: Array<Array<CellData | undefined>> = [];
  for (let r = 0; r < rows; r++) {
    const rowCells: Array<CellData | undefined> = [];
    for (let c = 0; c < cols; c++) {
      rowCells.push(cloneCell(getCell(sheet, norm.start.row + r, norm.start.col + c)));
    }
    cells.push(rowCells);
  }
  return { rows, cols, cells };
}

export function pasteInternalBlock(
  ctx: StoreContext,
  targetStart: CellCoord,
  block: InternalClipboardBlock,
  sourceOrigin: CellCoord,
): void {
  const sheet = ctx.getActiveSheet();
  const beforeSel = ctx.captureSelection();
  const deltas: CellDelta[] = [];
  const changed: CellRefKey[] = [];
  const deltaRow = targetStart.row - sourceOrigin.row;
  const deltaCol = targetStart.col - sourceOrigin.col;

  const endRow = Math.min(MAX_ROWS - 1, targetStart.row + block.rows - 1);
  const endCol = Math.min(MAX_COLS - 1, targetStart.col + block.cols - 1);
  const grew = endRow >= sheet.rowCount || endCol >= sheet.colCount;

  for (let r = 0; r < block.rows; r++) {
    const destR = targetStart.row + r;
    if (destR >= MAX_ROWS) break;
    for (let c = 0; c < block.cols; c++) {
      const destC = targetStart.col + c;
      if (destC >= MAX_COLS) break;
      const srcCell = block.cells[r]?.[c];
      const prev = cloneCell(getCell(sheet, destR, destC));
      let next: CellData | undefined;
      if (srcCell) {
        next = cloneCell(srcCell);
        if (next?.f) {
          next.f = shiftFormulaReferences(next.f, deltaRow, deltaCol);
        }
        next = cleanCellData(next);
      }
      if (cellsEqual(prev, next)) continue;
      setCell(sheet, destR, destC, next);
      deltas.push({
        sheetId: sheet.id,
        row: destR,
        col: destC,
        before: prev,
        after: cloneCell(next),
      });
      changed.push({ sheetId: sheet.id, row: destR, col: destC });
    }
  }

  if (deltas.length === 0) return;

  ctx.setSelectionRaw(
    { ...targetStart },
    { start: { ...targetStart }, end: { row: endRow, col: endCol } },
  );

  ctx.history.push({
    kind: "cells",
    deltas,
    beforeSelection: beforeSel,
    afterSelection: ctx.captureSelection(),
  });
  ctx.markDirty();
  const affected = ctx.engine.invalidateCells(ctx.getWorkbook(), changed);
  ctx.emit({ type: grew ? "structure" : "cells", affectedCells: affected });
}

export function pasteTextMatrix(
  ctx: StoreContext,
  targetStart: CellCoord,
  matrix: string[][],
): void {
  if (matrix.length === 0) return;
  const sheet = ctx.getActiveSheet();
  const beforeSel = ctx.captureSelection();
  const deltas: CellDelta[] = [];
  const changed: CellRefKey[] = [];

  let maxR = targetStart.row;
  let maxC = targetStart.col;
  const prevRows = sheet.rowCount;
  const prevCols = sheet.colCount;

  for (let r = 0; r < matrix.length; r++) {
    const destR = targetStart.row + r;
    if (destR >= MAX_ROWS) break;
    const rowData = matrix[r]!;
    for (let c = 0; c < rowData.length; c++) {
      const destC = targetStart.col + c;
      if (destC >= MAX_COLS) break;
      if (destR > maxR) maxR = destR;
      if (destC > maxC) maxC = destC;

      const prev = cloneCell(getCell(sheet, destR, destC));
      const parsed = parseCellInput(rowData[c] ?? "");
      const colMeta = getColumnMeta(sheet, destC);
      let style = prev?.s ? { ...prev.s } : undefined;
      if (parsed.inferredFormat && !style?.format && !colMeta?.format) {
        style = { ...(style ?? {}), format: parsed.inferredFormat };
      }
      const next = cleanCellData({
        v: parsed.v,
        f: parsed.f,
        s: style,
      });
      if (cellsEqual(prev, next)) continue;
      setCell(sheet, destR, destC, next);
      deltas.push({
        sheetId: sheet.id,
        row: destR,
        col: destC,
        before: prev,
        after: cloneCell(next),
      });
      changed.push({ sheetId: sheet.id, row: destR, col: destC });
    }
  }

  if (deltas.length === 0) return;

  ctx.setSelectionRaw(
    { ...targetStart },
    { start: { ...targetStart }, end: { row: maxR, col: maxC } },
  );

  ctx.history.push({
    kind: "cells",
    deltas,
    beforeSelection: beforeSel,
    afterSelection: ctx.captureSelection(),
  });
  ctx.markDirty();
  const affected = ctx.engine.invalidateCells(ctx.getWorkbook(), changed);
  const grew = sheet.rowCount !== prevRows || sheet.colCount !== prevCols;
  ctx.emit({ type: grew ? "structure" : "cells", affectedCells: affected });
}

export function fillRange(
  ctx: StoreContext,
  sourceRange: CellRange,
  targetRange: CellRange,
): void {
  const sheet = ctx.getActiveSheet();
  const src = normalizeRange(sourceRange);
  const tgt = normalizeRange(targetRange);
  const srcRows = src.end.row - src.start.row + 1;
  const srcCols = src.end.col - src.start.col + 1;

  const beforeSel = ctx.captureSelection();
  const deltas: CellDelta[] = [];
  const changed: CellRefKey[] = [];

  const verticalFill =
    tgt.start.col === src.start.col && tgt.end.col === src.end.col;
  const horizontalFill =
    tgt.start.row === src.start.row && tgt.end.row === src.end.row;

  for (let r = tgt.start.row; r <= tgt.end.row; r++) {
    for (let c = tgt.start.col; c <= tgt.end.col; c++) {
      // Skip source cells themselves
      if (
        r >= src.start.row &&
        r <= src.end.row &&
        c >= src.start.col &&
        c <= src.end.col
      ) {
        continue;
      }

      const relR = mod(r - src.start.row, srcRows);
      const relC = mod(c - src.start.col, srcCols);
      const origR = src.start.row + relR;
      const origC = src.start.col + relC;
      const srcCell = getCell(sheet, origR, origC);

      const prev = cloneCell(getCell(sheet, r, c));
      let next: CellData | undefined;

      if (srcCell?.f) {
        next = cleanCellData({
          f: shiftFormulaReferences(srcCell.f, r - origR, c - origC),
          s: srcCell.s ? { ...srcCell.s } : undefined,
        });
      } else if (verticalFill && srcRows >= 2) {
        const step = detectNumericStep(
          Array.from({ length: srcRows }, (_, i) =>
            getCell(sheet, src.start.row + i, c),
          ),
        );
        const baseVal = getCell(sheet, src.start.row, c)?.v;
        if (step !== null && typeof baseVal === "number") {
          next = cleanCellData({
            v: baseVal + step * (r - src.start.row),
            s: srcCell?.s ? { ...srcCell.s } : undefined,
          });
        } else {
          next = cloneCell(srcCell);
        }
      } else if (horizontalFill && srcCols >= 2) {
        const step = detectNumericStep(
          Array.from({ length: srcCols }, (_, i) =>
            getCell(sheet, r, src.start.col + i),
          ),
        );
        const baseVal = getCell(sheet, r, src.start.col)?.v;
        if (step !== null && typeof baseVal === "number") {
          next = cleanCellData({
            v: baseVal + step * (c - src.start.col),
            s: srcCell?.s ? { ...srcCell.s } : undefined,
          });
        } else {
          next = cloneCell(srcCell);
        }
      } else {
        next = cloneCell(srcCell);
      }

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

  ctx.setSelectionRaw(ctx.getActiveCell(), {
    start: { ...tgt.start },
    end: { ...tgt.end },
  });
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

export function moveRange(
  ctx: StoreContext,
  source: CellRange,
  destTopLeft: CellCoord,
): void {
  const sheet = ctx.getActiveSheet();
  const src = normalizeRange(source);
  const rows = src.end.row - src.start.row + 1;
  const cols = src.end.col - src.start.col + 1;
  const destRow = clamp(destTopLeft.row, 0, Math.max(0, sheet.rowCount - rows));
  const destCol = clamp(destTopLeft.col, 0, Math.max(0, sheet.colCount - cols));
  if (destRow === src.start.row && destCol === src.start.col) return;

  const beforeSel = ctx.captureSelection();
  const snapshot: Array<Array<CellData | undefined>> = [];
  for (let r = 0; r < rows; r++) {
    const rowList: Array<CellData | undefined> = [];
    for (let c = 0; c < cols; c++) {
      rowList.push(cloneCell(getCell(sheet, src.start.row + r, src.start.col + c)));
    }
    snapshot.push(rowList);
  }

  const touched = new Map<string, { row: number; col: number; before: CellData | undefined }>();
  const recordBefore = (r: number, c: number): void => {
    const key = `${r},${c}`;
    if (!touched.has(key)) {
      touched.set(key, { row: r, col: c, before: cloneCell(getCell(sheet, r, c)) });
    }
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      recordBefore(src.start.row + r, src.start.col + c);
      setCell(sheet, src.start.row + r, src.start.col + c, undefined);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const nr = destRow + r;
      const nc = destCol + c;
      recordBefore(nr, nc);
      setCell(sheet, nr, nc, cloneCell(snapshot[r]?.[c]));
    }
  }

  const deltas: CellDelta[] = [];
  const changed: CellRefKey[] = [];
  for (const item of touched.values()) {
    const after = cloneCell(getCell(sheet, item.row, item.col));
    if (cellsEqual(item.before, after)) continue;
    deltas.push({
      sheetId: sheet.id,
      row: item.row,
      col: item.col,
      before: item.before,
      after,
    });
    changed.push({ sheetId: sheet.id, row: item.row, col: item.col });
  }

  if (deltas.length === 0) return;

  ctx.setSelectionRaw(
    { row: destRow, col: destCol },
    {
      start: { row: destRow, col: destCol },
      end: { row: destRow + rows - 1, col: destCol + cols - 1 },
    },
  );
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
