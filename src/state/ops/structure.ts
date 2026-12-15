import {
  remapIndexOnMove,
  rewriteFormulaForStructuralChange,
  type StructuralChange,
} from "../../formula/refs";
import {
  addressToCoord,
  coordToAddress,
  MAX_COLS,
  MAX_ROWS,
} from "../../model/address";
import {
  getColumnMeta,
  getSheetContentBounds,
  setColumnMeta,
  setRowMeta,
} from "../../model/document";
import {
  clampMergesToGrid,
  crossesFrozenSeam,
  remapMergesOnDeleteCols,
  remapMergesOnDeleteRows,
  remapMergesOnInsertCols,
  remapMergesOnInsertRows,
  remapMergesOnMoveCols,
  remapMergesOnMoveRows,
} from "../../model/merges";
import type {
  CellAlign,
  CellData,
  CellFormat,
  SheetData,
  WorkbookData,
} from "../../model/types";
import type { StoreContext } from "../context";
import { clamp } from "./helpers";
import { remapSheetMerges } from "./merges";

export function rewriteAllWorkbookFormulas(
  workbook: WorkbookData,
  change: StructuralChange,
): void {
  for (const s of workbook.sheets) {
    for (const cell of Object.values(s.cells)) {
      if (cell.f) {
        cell.f = rewriteFormulaForStructuralChange(cell.f, s.name, change);
      }
    }
  }
}

export function setColumnWidth(
  ctx: StoreContext,
  col: number,
  width: number,
): void {
  const sheet = ctx.getActiveSheet();
  const prev = getColumnMeta(sheet, col);
  if (prev?.width === Math.round(width)) return;
  ctx.runStructuralMutation(
    () => {
      setColumnMeta(sheet, col, { ...(prev ?? {}), width });
    },
    "structure",
    true,
  );
}

export function setColumnFormat(
  ctx: StoreContext,
  col: number,
  format: CellFormat | undefined,
): void {
  const sheet = ctx.getActiveSheet();
  const prev = getColumnMeta(sheet, col);
  ctx.runStructuralMutation(
    () => {
      setColumnMeta(sheet, col, { ...(prev ?? {}), format });
    },
    "structure",
    true,
  );
}

export function setColumnAlign(
  ctx: StoreContext,
  col: number,
  align: CellAlign | undefined,
): void {
  const sheet = ctx.getActiveSheet();
  const prev = getColumnMeta(sheet, col);
  ctx.runStructuralMutation(
    () => {
      setColumnMeta(sheet, col, { ...(prev ?? {}), align });
    },
    "structure",
    true,
  );
}

export function setRowHeight(
  ctx: StoreContext,
  row: number,
  height: number | undefined,
): void {
  const sheet = ctx.getActiveSheet();
  const prev = sheet.rows?.[String(row)];
  const target = height !== undefined ? Math.round(height) : undefined;
  if (prev?.height === target) return;
  ctx.runStructuralMutation(
    () => {
      const next = { ...(prev ?? {}) };
      if (target !== undefined) next.height = target;
      else delete next.height;
      setRowMeta(sheet, row, next);
    },
    "structure",
    true,
  );
}

export function setFrozen(
  ctx: StoreContext,
  frozenRows?: number,
  frozenCols?: number,
): void {
  const sheet = ctx.getActiveSheet();
  ctx.runStructuralMutation(
    () => {
      if (frozenRows !== undefined) {
        if (frozenRows <= 0) delete sheet.frozenRows;
        else sheet.frozenRows = Math.min(frozenRows, sheet.rowCount - 1);
      }
      if (frozenCols !== undefined) {
        if (frozenCols <= 0) delete sheet.frozenCols;
        else sheet.frozenCols = Math.min(frozenCols, sheet.colCount - 1);
      }
      remapSheetMerges(sheet, (ms) =>
        ms.filter((m) => !crossesFrozenSeam(m, sheet.frozenRows, sheet.frozenCols)),
      );
    },
    "structure",
    true,
  );
}

export function insertRows(
  ctx: StoreContext,
  atRow: number,
  count = 1,
): void {
  if (count <= 0) return;
  const sheet = ctx.getActiveSheet();
  if (sheet.rowCount + count > MAX_ROWS) return;
  const insertAt = clamp(atRow, 0, sheet.rowCount);

  ctx.runStructuralMutation(() => {
    sheet.rowCount += count;
    const nextCells: Record<string, CellData> = {};
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord) continue;
      const nextRow = coord.row >= insertAt ? coord.row + count : coord.row;
      nextCells[coordToAddress(nextRow, coord.col)] = cell;
    }
    sheet.cells = nextCells;

    if (sheet.rows) {
      const nextRows: SheetData["rows"] = {};
      for (const [k, meta] of Object.entries(sheet.rows)) {
        const r = Number.parseInt(k, 10);
        const nextR = r >= insertAt ? r + count : r;
        nextRows[String(nextR)] = meta;
      }
      sheet.rows = nextRows;
    }

    if (sheet.frozenRows && insertAt < sheet.frozenRows) {
      sheet.frozenRows += count;
    }

    remapSheetMerges(sheet, (ms) => remapMergesOnInsertRows(ms, insertAt, count));

    rewriteAllWorkbookFormulas(ctx.getWorkbook(), {
      kind: "insert-rows",
      sheetName: sheet.name,
      atRow: insertAt,
      count,
    });
  });
}

export function deleteRows(
  ctx: StoreContext,
  atRow: number,
  count = 1,
): void {
  if (count <= 0) return;
  const sheet = ctx.getActiveSheet();
  if (sheet.rowCount <= 1) return;
  const delAt = clamp(atRow, 0, sheet.rowCount - 1);
  const actualCount = Math.min(count, sheet.rowCount - 1, sheet.rowCount - delAt);
  if (actualCount <= 0) return;

  ctx.runStructuralMutation(() => {
    sheet.rowCount -= actualCount;
    const nextCells: Record<string, CellData> = {};
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord) continue;
      if (coord.row >= delAt && coord.row < delAt + actualCount) continue;
      const nextRow =
        coord.row >= delAt + actualCount ? coord.row - actualCount : coord.row;
      nextCells[coordToAddress(nextRow, coord.col)] = cell;
    }
    sheet.cells = nextCells;

    if (sheet.rows) {
      const nextRows: SheetData["rows"] = {};
      for (const [k, meta] of Object.entries(sheet.rows)) {
        const r = Number.parseInt(k, 10);
        if (r >= delAt && r < delAt + actualCount) continue;
        const nextR = r >= delAt + actualCount ? r - actualCount : r;
        nextRows[String(nextR)] = meta;
      }
      sheet.rows = Object.keys(nextRows).length > 0 ? nextRows : undefined;
    }

    if (sheet.frozenRows) {
      sheet.frozenRows = Math.min(sheet.frozenRows, sheet.rowCount - 1);
      if (sheet.frozenRows <= 0) delete sheet.frozenRows;
    }

    remapSheetMerges(sheet, (ms) => remapMergesOnDeleteRows(ms, delAt, actualCount));

    rewriteAllWorkbookFormulas(ctx.getWorkbook(), {
      kind: "delete-rows",
      sheetName: sheet.name,
      atRow: delAt,
      count: actualCount,
    });
    ctx.clampSelection();
  });
}

export function insertCols(
  ctx: StoreContext,
  atCol: number,
  count = 1,
): void {
  if (count <= 0) return;
  const sheet = ctx.getActiveSheet();
  if (sheet.colCount + count > MAX_COLS) return;
  const insertAt = clamp(atCol, 0, sheet.colCount);

  ctx.runStructuralMutation(() => {
    sheet.colCount += count;
    const nextCells: Record<string, CellData> = {};
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord) continue;
      const nextCol = coord.col >= insertAt ? coord.col + count : coord.col;
      nextCells[coordToAddress(coord.row, nextCol)] = cell;
    }
    sheet.cells = nextCells;

    if (sheet.columns) {
      const nextCols: SheetData["columns"] = {};
      for (const [k, meta] of Object.entries(sheet.columns)) {
        const c = Number.parseInt(k, 10);
        const nextC = c >= insertAt ? c + count : c;
        nextCols[String(nextC)] = meta;
      }
      sheet.columns = nextCols;
    }

    if (sheet.frozenCols && insertAt < sheet.frozenCols) {
      sheet.frozenCols += count;
    }

    remapSheetMerges(sheet, (ms) => remapMergesOnInsertCols(ms, insertAt, count));

    rewriteAllWorkbookFormulas(ctx.getWorkbook(), {
      kind: "insert-cols",
      sheetName: sheet.name,
      atCol: insertAt,
      count,
    });
  });
}

export function deleteCols(
  ctx: StoreContext,
  atCol: number,
  count = 1,
): void {
  if (count <= 0) return;
  const sheet = ctx.getActiveSheet();
  if (sheet.colCount <= 1) return;
  const delAt = clamp(atCol, 0, sheet.colCount - 1);
  const actualCount = Math.min(count, sheet.colCount - 1, sheet.colCount - delAt);
  if (actualCount <= 0) return;

  ctx.runStructuralMutation(() => {
    sheet.colCount -= actualCount;
    const nextCells: Record<string, CellData> = {};
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord) continue;
      if (coord.col >= delAt && coord.col < delAt + actualCount) continue;
      const nextCol =
        coord.col >= delAt + actualCount ? coord.col - actualCount : coord.col;
      nextCells[coordToAddress(coord.row, nextCol)] = cell;
    }
    sheet.cells = nextCells;

    if (sheet.columns) {
      const nextCols: SheetData["columns"] = {};
      for (const [k, meta] of Object.entries(sheet.columns)) {
        const c = Number.parseInt(k, 10);
        if (c >= delAt && c < delAt + actualCount) continue;
        const nextC = c >= delAt + actualCount ? c - actualCount : c;
        nextCols[String(nextC)] = meta;
      }
      sheet.columns = Object.keys(nextCols).length > 0 ? nextCols : undefined;
    }

    if (sheet.frozenCols) {
      sheet.frozenCols = Math.min(sheet.frozenCols, sheet.colCount - 1);
      if (sheet.frozenCols <= 0) delete sheet.frozenCols;
    }

    remapSheetMerges(sheet, (ms) => remapMergesOnDeleteCols(ms, delAt, actualCount));

    rewriteAllWorkbookFormulas(ctx.getWorkbook(), {
      kind: "delete-cols",
      sheetName: sheet.name,
      atCol: delAt,
      count: actualCount,
    });
    ctx.clampSelection();
  });
}

export function resizeGrid(
  ctx: StoreContext,
  nextRowCount: number,
  nextColCount: number,
): void {
  const sheet = ctx.getActiveSheet();
  const content = getSheetContentBounds(sheet);
  const minRows = Math.max(1, content.maxRow + 1);
  const minCols = Math.max(1, content.maxCol + 1);
  const targetRows = clamp(Math.trunc(nextRowCount), minRows, MAX_ROWS);
  const targetCols = clamp(Math.trunc(nextColCount), minCols, MAX_COLS);
  if (targetRows === sheet.rowCount && targetCols === sheet.colCount) return;

  ctx.runStructuralMutation(() => {
    sheet.rowCount = targetRows;
    sheet.colCount = targetCols;

    for (const addr of Object.keys(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord || coord.row >= targetRows || coord.col >= targetCols) {
        delete sheet.cells[addr];
      }
    }
    if (sheet.rows) {
      for (const k of Object.keys(sheet.rows)) {
        if (Number.parseInt(k, 10) >= targetRows) delete sheet.rows[k];
      }
      if (Object.keys(sheet.rows).length === 0) delete sheet.rows;
    }
    if (sheet.columns) {
      for (const k of Object.keys(sheet.columns)) {
        if (Number.parseInt(k, 10) >= targetCols) delete sheet.columns[k];
      }
      if (Object.keys(sheet.columns).length === 0) delete sheet.columns;
    }
    if (sheet.frozenRows) {
      sheet.frozenRows = Math.min(sheet.frozenRows, targetRows - 1);
      if (sheet.frozenRows <= 0) delete sheet.frozenRows;
    }
    if (sheet.frozenCols) {
      sheet.frozenCols = Math.min(sheet.frozenCols, targetCols - 1);
      if (sheet.frozenCols <= 0) delete sheet.frozenCols;
    }
    remapSheetMerges(sheet, (ms) => clampMergesToGrid(ms, targetRows, targetCols));
    ctx.clampSelection();
  });
}

export function moveRows(
  ctx: StoreContext,
  fromStart: number,
  count: number,
  toIndex: number,
): void {
  const sheet = ctx.getActiveSheet();
  if (count <= 0) return;
  const start = clamp(fromStart, 0, sheet.rowCount - 1);
  const actualCount = Math.min(count, sheet.rowCount - start);
  const target = clamp(toIndex, 0, sheet.rowCount);
  if (target >= start && target <= start + actualCount) return;

  ctx.runStructuralMutation(() => {
    const nextCells: Record<string, CellData> = {};
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord) continue;
      const nextRow = remapIndexOnMove(coord.row, start, actualCount, target);
      nextCells[coordToAddress(nextRow, coord.col)] = cell;
    }
    sheet.cells = nextCells;

    if (sheet.rows) {
      const nextRows: SheetData["rows"] = {};
      for (const [k, meta] of Object.entries(sheet.rows)) {
        const r = Number.parseInt(k, 10);
        const nextR = remapIndexOnMove(r, start, actualCount, target);
        nextRows[String(nextR)] = meta;
      }
      sheet.rows = nextRows;
    }

    remapSheetMerges(sheet, (ms) => remapMergesOnMoveRows(ms, start, actualCount, target));

    rewriteAllWorkbookFormulas(ctx.getWorkbook(), {
      kind: "move-rows",
      sheetName: sheet.name,
      fromStart: start,
      count: actualCount,
      toIndex: target,
    });

    const destStart = target < start ? target : target - actualCount;
    ctx.setSelectionRaw(
      { row: destStart, col: 0 },
      {
        start: { row: destStart, col: 0 },
        end: { row: destStart + actualCount - 1, col: sheet.colCount - 1 },
      },
    );
  });
}

export function moveCols(
  ctx: StoreContext,
  fromStart: number,
  count: number,
  toIndex: number,
): void {
  const sheet = ctx.getActiveSheet();
  if (count <= 0) return;
  const start = clamp(fromStart, 0, sheet.colCount - 1);
  const actualCount = Math.min(count, sheet.colCount - start);
  const target = clamp(toIndex, 0, sheet.colCount);
  if (target >= start && target <= start + actualCount) return;

  ctx.runStructuralMutation(() => {
    const nextCells: Record<string, CellData> = {};
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord) continue;
      const nextCol = remapIndexOnMove(coord.col, start, actualCount, target);
      nextCells[coordToAddress(coord.row, nextCol)] = cell;
    }
    sheet.cells = nextCells;

    if (sheet.columns) {
      const nextCols: SheetData["columns"] = {};
      for (const [k, meta] of Object.entries(sheet.columns)) {
        const c = Number.parseInt(k, 10);
        const nextC = remapIndexOnMove(c, start, actualCount, target);
        nextCols[String(nextC)] = meta;
      }
      sheet.columns = nextCols;
    }

    remapSheetMerges(sheet, (ms) => remapMergesOnMoveCols(ms, start, actualCount, target));

    rewriteAllWorkbookFormulas(ctx.getWorkbook(), {
      kind: "move-cols",
      sheetName: sheet.name,
      fromStart: start,
      count: actualCount,
      toIndex: target,
    });

    const destStart = target < start ? target : target - actualCount;
    ctx.setSelectionRaw(
      { row: 0, col: destStart },
      {
        start: { row: 0, col: destStart },
        end: { row: sheet.rowCount - 1, col: destStart + actualCount - 1 },
      },
    );
  });
}
