import {
  formatCellValue,
  resolveEffectiveFormat,
  type FormatOptions,
} from "../format/formatter";
import { parseCellInput, type ParseInputOptions } from "../format/parser";
import { compareValues } from "../formula/functions";
import {
  FormulaEngine,
  type CellRefKey,
  type ExchangeRateProvider,
} from "../formula/graph";
import {
  remapIndexOnMove,
  rewriteFormulaForStructuralChange,
  shiftFormulaReferences,
  type StructuralChange,
} from "../formula/refs";
import {
  UndoHistory,
  type CellDelta,
  type SelectionSnapshot,
} from "../history/history";
import {
  addressToCoord,
  coordToAddress,
  MAX_COLS,
  MAX_ROWS,
  normalizeRange,
} from "../model/address";
import {
  cleanCellData,
  cleanCellStyle,
  cloneWorkbook,
  createEmptySheet,
  getActiveSheet,
  getCell,
  getColumnMeta,
  getSheetById,
  getSheetContentBounds,
  getSheetUsedBounds,
  setCell,
  setColumnMeta,
  setRowMeta,
  uniqueSheetName,
} from "../model/document";
import {
  clampMergesToGrid,
  crossesFrozenSeam,
  expandRangeForMerges,
  findMergeAt,
  parseSheetMerges,
  rangesOverlap,
  remapMergesOnDeleteCols,
  remapMergesOnDeleteRows,
  remapMergesOnInsertCols,
  remapMergesOnInsertRows,
  remapMergesOnMoveCols,
  remapMergesOnMoveRows,
  serializeSheetMerges,
} from "../model/merges";
import {
  isCellError,
  type BorderEdge,
  type BorderStyleKind,
  type CellAlign,
  type CellBorders,
  type CellCoord,
  type CellData,
  type CellFormat,
  type CellRange,
  type CellStyle,
  type ColorValue,
  type EvaluatedValue,
  type SheetData,
  type WorkbookData,
} from "../model/types";

export type BorderPreset =
  | "all"
  | "inner"
  | "horizontal"
  | "vertical"
  | "outer"
  | "left"
  | "top"
  | "right"
  | "bottom"
  | "clear";

export type MergeMode = "all" | "horizontal" | "vertical";

export type StoreEventType =
  | "cells"
  | "selection"
  | "structure"
  | "sheet"
  | "reset";

export interface StoreEvent {
  type: StoreEventType;
  affectedCells?: CellRefKey[];
}

export type StoreListener = (event: StoreEvent) => void;

export interface SelectionSummary {
  count: number;
  numericCount: number;
  sum: number;
  average: number;
  min: number;
  max: number;
}

export interface InternalClipboardBlock {
  rows: number;
  cols: number;
  cells: Array<Array<CellData | undefined>>;
}

export class WorkbookStore {
  private workbook: WorkbookData;
  private engine = new FormulaEngine();
  private history = new UndoHistory(100);
  private listeners = new Set<StoreListener>();

  private activeCell: CellCoord = { row: 0, col: 0 };
  private selection: CellRange = {
    start: { row: 0, col: 0 },
    end: { row: 0, col: 0 },
  };
  private dirty = false;

  constructor(workbook: WorkbookData, rateProvider?: ExchangeRateProvider) {
    this.workbook = workbook;
    this.engine.setExchangeRateProvider(rateProvider);
    this.ensureActiveSheet();
    this.engine.rebuild(this.workbook);
  }

  recalculateFormulas(): void {
    this.engine.rebuild(this.workbook);
    this.emit({ type: "cells" });
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: StoreEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  getWorkbook(): WorkbookData {
    return this.workbook;
  }

  getActiveSheet(): SheetData {
    return getActiveSheet(this.workbook);
  }

  getActiveCell(): CellCoord {
    return { ...this.activeCell };
  }

  getSelection(): CellRange {
    return normalizeRange(this.selection);
  }

  getRawSelection(): CellRange {
    return {
      start: { ...this.selection.start },
      end: { ...this.selection.end },
    };
  }

  isDirty(): boolean {
    return this.dirty;
  }

  markSaved(): void {
    this.dirty = false;
  }

  canUndo(): boolean {
    return this.history.canUndo();
  }

  canRedo(): boolean {
    return this.history.canRedo();
  }

  replaceWorkbook(next: WorkbookData, opts?: { preserveSelection?: boolean }): void {
    this.workbook = next;
    this.ensureActiveSheet();
    this.history.clear();
    this.dirty = false;
    this.engine.rebuild(this.workbook);
    if (!opts?.preserveSelection) {
      this.activeCell = { row: 0, col: 0 };
      this.selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } };
    } else {
      this.clampSelection();
    }
    this.emit({ type: "reset" });
  }

  getCellData(row: number, col: number, sheet?: SheetData): CellData | undefined {
    return getCell(sheet ?? this.getActiveSheet(), row, col);
  }

  getEvaluatedValue(
    row: number,
    col: number,
    sheet?: SheetData,
  ): EvaluatedValue {
    return this.engine.getValue(sheet ?? this.getActiveSheet(), row, col);
  }

  getRawInputText(row: number, col: number, sheet?: SheetData): string {
    const cell = this.getCellData(row, col, sheet);
    if (!cell) return "";
    if (cell.f !== undefined) return cell.f;
    if (cell.v === undefined) return "";
    if (typeof cell.v === "boolean") return cell.v ? "TRUE" : "FALSE";
    return String(cell.v);
  }

  getMerges(sheet?: SheetData): CellRange[] {
    return parseSheetMerges(sheet ?? this.getActiveSheet());
  }

  getMergeAt(row: number, col: number, sheet?: SheetData): CellRange | undefined {
    return findMergeAt(parseSheetMerges(sheet ?? this.getActiveSheet()), row, col);
  }

  hasMergeInRange(range?: CellRange): boolean {
    const sheet = this.getActiveSheet();
    const norm = normalizeRange(range ?? this.selection);
    return parseSheetMerges(sheet).some((m) => rangesOverlap(m, norm));
  }

  setSelection(active: CellCoord, anchor?: CellCoord): void {
    const sheet = this.getActiveSheet();
    const clampedActive = {
      row: clamp(active.row, 0, sheet.rowCount - 1),
      col: clamp(active.col, 0, sheet.colCount - 1),
    };
    const merges = parseSheetMerges(sheet);
    if (!anchor) {
      const hit = findMergeAt(merges, clampedActive.row, clampedActive.col);
      if (hit) {
        this.activeCell = { ...hit.start };
        this.selection = { start: { ...hit.start }, end: { ...hit.end } };
      } else {
        this.activeCell = clampedActive;
        this.selection = { start: { ...clampedActive }, end: { ...clampedActive } };
      }
      this.emit({ type: "selection" });
      return;
    }

    const clampedAnchor = {
      row: clamp(anchor.row, 0, sheet.rowCount - 1),
      col: clamp(anchor.col, 0, sheet.colCount - 1),
    };
    const expanded = expandRangeForMerges(merges, {
      start: clampedAnchor,
      end: clampedActive,
    });
    const activeMerge = findMergeAt(merges, clampedActive.row, clampedActive.col);
    this.activeCell = activeMerge ? { ...activeMerge.start } : clampedActive;
    this.selection = expanded;
    this.emit({ type: "selection" });
  }

  extendSelectionTo(target: CellCoord): void {
    const sheet = this.getActiveSheet();
    const clampedTarget = {
      row: clamp(target.row, 0, sheet.rowCount - 1),
      col: clamp(target.col, 0, sheet.colCount - 1),
    };
    const merges = parseSheetMerges(sheet);
    if (merges.length === 0) {
      this.selection = {
        start: { ...this.selection.start },
        end: clampedTarget,
      };
    } else {
      const expanded = expandRangeForMerges(merges, {
        start: this.activeCell,
        end: clampedTarget,
      });
      this.selection = expanded;
    }
    this.emit({ type: "selection" });
  }

  selectRow(row: number, extend = false): void {
    const sheet = this.getActiveSheet();
    const r = clamp(row, 0, sheet.rowCount - 1);
    if (extend) {
      this.selection = {
        start: { row: this.selection.start.row, col: 0 },
        end: { row: r, col: sheet.colCount - 1 },
      };
    } else {
      this.activeCell = { row: r, col: 0 };
      this.selection = {
        start: { row: r, col: 0 },
        end: { row: r, col: sheet.colCount - 1 },
      };
    }
    this.emit({ type: "selection" });
  }

  selectColumn(col: number, extend = false): void {
    const sheet = this.getActiveSheet();
    const c = clamp(col, 0, sheet.colCount - 1);
    if (extend) {
      this.selection = {
        start: { row: 0, col: this.selection.start.col },
        end: { row: sheet.rowCount - 1, col: c },
      };
    } else {
      this.activeCell = { row: 0, col: c };
      this.selection = {
        start: { row: 0, col: c },
        end: { row: sheet.rowCount - 1, col: c },
      };
    }
    this.emit({ type: "selection" });
  }

  selectAll(): void {
    const sheet = this.getActiveSheet();
    this.selection = {
      start: { row: 0, col: 0 },
      end: { row: sheet.rowCount - 1, col: sheet.colCount - 1 },
    };
    this.emit({ type: "selection" });
  }

  setCellRaw(
    row: number,
    col: number,
    rawInput: string,
    parseOpts?: ParseInputOptions,
  ): void {
    const sheet = this.getActiveSheet();
    const beforeSel = this.captureSelection();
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
    const afterSel = this.captureSelection();
    this.history.push({
      kind: "cells",
      deltas: [{ sheetId: sheet.id, row, col, before: prev, after: cloneCell(next) }],
      beforeSelection: beforeSel,
      afterSelection: afterSel,
    });
    this.dirty = true;
    const affected = this.engine.invalidateCells(this.workbook, [
      { sheetId: sheet.id, row, col },
    ]);
    this.emit({ type: "cells", affectedCells: affected });
  }

  clearRange(range?: CellRange, opts?: { clearStyles?: boolean }): void {
    const sheet = this.getActiveSheet();
    const norm = normalizeRange(range ?? this.selection);
    const beforeSel = this.captureSelection();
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

    this.history.push({
      kind: "cells",
      deltas,
      beforeSelection: beforeSel,
      afterSelection: this.captureSelection(),
    });
    this.dirty = true;
    const affected = this.engine.invalidateCells(this.workbook, changed);
    this.emit({ type: "cells", affectedCells: affected });
  }

  updateRangeStyle(
    updater: (
      current: CellStyle | undefined,
      row: number,
      col: number,
    ) => CellStyle | undefined,
    range?: CellRange,
  ): void {
    const sheet = this.getActiveSheet();
    const norm = normalizeRange(range ?? this.selection);
    const beforeSel = this.captureSelection();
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

    this.history.push({
      kind: "cells",
      deltas,
      beforeSelection: beforeSel,
      afterSelection: this.captureSelection(),
    });
    this.dirty = true;
    this.emit({ type: "cells", affectedCells: changed });
  }

  adjustRangeDecimals(
    delta: -1 | 1,
    defaultDecimals: number,
    range?: CellRange,
  ): void {
    const sheet = this.getActiveSheet();
    this.updateRangeStyle((s, r, c) => {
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
        const val = this.getEvaluatedValue(r, c, sheet);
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
    }, range);
  }

  applyRangeBorders(
    preset: BorderPreset,
    style: BorderStyleKind,
    color?: ColorValue,
    range?: CellRange,
  ): void {
    const sheet = this.getActiveSheet();
    const norm = normalizeRange(range ?? this.selection);
    const beforeSel = this.captureSelection();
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
    this.history.push({
      kind: "cells",
      deltas,
      beforeSelection: beforeSel,
      afterSelection: this.captureSelection(),
    });
    this.dirty = true;
    this.emit({ type: "cells", affectedCells: changed });
  }

  copyRange(range?: CellRange): InternalClipboardBlock {
    const sheet = this.getActiveSheet();
    const norm = normalizeRange(range ?? this.selection);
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

  pasteInternalBlock(
    targetStart: CellCoord,
    block: InternalClipboardBlock,
    sourceOrigin: CellCoord,
  ): void {
    const sheet = this.getActiveSheet();
    const beforeSel = this.captureSelection();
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

    this.selection = {
      start: { ...targetStart },
      end: { row: endRow, col: endCol },
    };
    this.activeCell = { ...targetStart };

    this.history.push({
      kind: "cells",
      deltas,
      beforeSelection: beforeSel,
      afterSelection: this.captureSelection(),
    });
    this.dirty = true;
    const affected = this.engine.invalidateCells(this.workbook, changed);
    this.emit({ type: grew ? "structure" : "cells", affectedCells: affected });
  }

  pasteTextMatrix(targetStart: CellCoord, matrix: string[][]): void {
    if (matrix.length === 0) return;
    const sheet = this.getActiveSheet();
    const beforeSel = this.captureSelection();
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

    this.activeCell = { ...targetStart };
    this.selection = { start: { ...targetStart }, end: { row: maxR, col: maxC } };

    this.history.push({
      kind: "cells",
      deltas,
      beforeSelection: beforeSel,
      afterSelection: this.captureSelection(),
    });
    this.dirty = true;
    const affected = this.engine.invalidateCells(this.workbook, changed);
    const grew = sheet.rowCount !== prevRows || sheet.colCount !== prevCols;
    this.emit({ type: grew ? "structure" : "cells", affectedCells: affected });
  }

  /**
   * Drag-fill from sourceRange across targetRange.
   * Shifts relative formula references and detects linear numeric progressions.
   */
  fillRange(sourceRange: CellRange, targetRange: CellRange): void {
    const sheet = this.getActiveSheet();
    const src = normalizeRange(sourceRange);
    const tgt = normalizeRange(targetRange);
    const srcRows = src.end.row - src.start.row + 1;
    const srcCols = src.end.col - src.start.col + 1;

    const beforeSel = this.captureSelection();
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

    this.selection = { start: { ...tgt.start }, end: { ...tgt.end } };
    this.history.push({
      kind: "cells",
      deltas,
      beforeSelection: beforeSel,
      afterSelection: this.captureSelection(),
    });
    this.dirty = true;
    const affected = this.engine.invalidateCells(this.workbook, changed);
    this.emit({ type: "cells", affectedCells: affected });
  }

  setColumnWidth(col: number, width: number): void {
    const sheet = this.getActiveSheet();
    const prev = getColumnMeta(sheet, col);
    if (prev?.width === Math.round(width)) return;
    this.runStructuralMutation(
      () => {
        setColumnMeta(sheet, col, { ...(prev ?? {}), width });
      },
      "structure",
      true,
    );
  }

  setColumnFormat(col: number, format: CellFormat | undefined): void {
    const sheet = this.getActiveSheet();
    const prev = getColumnMeta(sheet, col);
    this.runStructuralMutation(
      () => {
        setColumnMeta(sheet, col, { ...(prev ?? {}), format });
      },
      "structure",
      true,
    );
  }

  setColumnAlign(col: number, align: CellAlign | undefined): void {
    const sheet = this.getActiveSheet();
    const prev = getColumnMeta(sheet, col);
    this.runStructuralMutation(
      () => {
        setColumnMeta(sheet, col, { ...(prev ?? {}), align });
      },
      "structure",
      true,
    );
  }

  setRowHeight(row: number, height: number | undefined): void {
    const sheet = this.getActiveSheet();
    const prev = sheet.rows?.[String(row)];
    const target = height !== undefined ? Math.round(height) : undefined;
    if (prev?.height === target) return;
    this.runStructuralMutation(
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

  private computeMergeTargets(
    sheet: SheetData,
    mode: MergeMode,
    range?: CellRange,
  ): { norm: CellRange; existing: CellRange[]; targets: CellRange[] } | "noop" | "frozen-seam" {
    const existing = parseSheetMerges(sheet);
    const norm = expandRangeForMerges(existing, range ?? this.selection);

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

  /**
   * Preflights a merge operation without mutating state.
   * Returns `"would-discard"` if any target merge region contains 2+ populated cells.
   */
  checkMergeRange(
    mode: MergeMode = "all",
    range?: CellRange,
  ): "ok" | "noop" | "frozen-seam" | "would-discard" {
    const sheet = this.getActiveSheet();
    const plan = this.computeMergeTargets(sheet, mode, range);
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

  mergeRange(
    mode: MergeMode = "all",
    range?: CellRange,
  ): "ok" | "noop" | "frozen-seam" {
    const sheet = this.getActiveSheet();
    const plan = this.computeMergeTargets(sheet, mode, range);
    if (typeof plan === "string") return plan;

    const { norm, existing, targets } = plan;
    this.runStructuralMutation(() => {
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

      this.setSheetMerges(sheet, kept);
      this.activeCell = { ...norm.start };
      this.selection = { start: { ...norm.start }, end: { ...norm.end } };
    });
    return "ok";
  }

  unmergeRange(range?: CellRange): boolean {
    const sheet = this.getActiveSheet();
    const existing = parseSheetMerges(sheet);
    if (existing.length === 0) return false;
    const norm = normalizeRange(range ?? this.selection);
    const kept = existing.filter((m) => !rangesOverlap(m, norm));
    if (kept.length === existing.length) return false;

    this.runStructuralMutation(() => {
      const serialized = serializeSheetMerges(kept);
      if (serialized) sheet.merges = serialized;
      else delete sheet.merges;
    });
    return true;
  }

  private setSheetMerges(sheet: SheetData, merges: CellRange[]): void {
    const ser = serializeSheetMerges(merges);
    if (ser) sheet.merges = ser;
    else delete sheet.merges;
  }

  private remapSheetMerges(
    sheet: SheetData,
    fn: (merges: CellRange[]) => CellRange[],
  ): void {
    if (sheet.merges && sheet.merges.length > 0) {
      this.setSheetMerges(sheet, fn(parseSheetMerges(sheet)));
    }
  }

  setFrozen(frozenRows?: number, frozenCols?: number): void {
    const sheet = this.getActiveSheet();
    this.runStructuralMutation(
      () => {
        if (frozenRows !== undefined) {
          if (frozenRows <= 0) delete sheet.frozenRows;
          else sheet.frozenRows = Math.min(frozenRows, sheet.rowCount - 1);
        }
        if (frozenCols !== undefined) {
          if (frozenCols <= 0) delete sheet.frozenCols;
          else sheet.frozenCols = Math.min(frozenCols, sheet.colCount - 1);
        }
        this.remapSheetMerges(sheet, (ms) =>
          ms.filter((m) => !crossesFrozenSeam(m, sheet.frozenRows, sheet.frozenCols)),
        );
      },
      "structure",
      true,
    );
  }

  insertRows(atRow: number, count = 1): void {
    if (count <= 0) return;
    const sheet = this.getActiveSheet();
    if (sheet.rowCount + count > MAX_ROWS) return;
    const insertAt = clamp(atRow, 0, sheet.rowCount);

    this.runStructuralMutation(() => {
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

      this.remapSheetMerges(sheet, (ms) => remapMergesOnInsertRows(ms, insertAt, count));

      this.rewriteAllWorkbookFormulas({
        kind: "insert-rows",
        sheetName: sheet.name,
        atRow: insertAt,
        count,
      });
    });
  }

  deleteRows(atRow: number, count = 1): void {
    if (count <= 0) return;
    const sheet = this.getActiveSheet();
    if (sheet.rowCount <= 1) return;
    const delAt = clamp(atRow, 0, sheet.rowCount - 1);
    const actualCount = Math.min(count, sheet.rowCount - 1, sheet.rowCount - delAt);
    if (actualCount <= 0) return;

    this.runStructuralMutation(() => {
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

      this.remapSheetMerges(sheet, (ms) => remapMergesOnDeleteRows(ms, delAt, actualCount));

      this.rewriteAllWorkbookFormulas({
        kind: "delete-rows",
        sheetName: sheet.name,
        atRow: delAt,
        count: actualCount,
      });
      this.clampSelection();
    });
  }

  insertCols(atCol: number, count = 1): void {
    if (count <= 0) return;
    const sheet = this.getActiveSheet();
    if (sheet.colCount + count > MAX_COLS) return;
    const insertAt = clamp(atCol, 0, sheet.colCount);

    this.runStructuralMutation(() => {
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

      this.remapSheetMerges(sheet, (ms) => remapMergesOnInsertCols(ms, insertAt, count));

      this.rewriteAllWorkbookFormulas({
        kind: "insert-cols",
        sheetName: sheet.name,
        atCol: insertAt,
        count,
      });
    });
  }

  deleteCols(atCol: number, count = 1): void {
    if (count <= 0) return;
    const sheet = this.getActiveSheet();
    if (sheet.colCount <= 1) return;
    const delAt = clamp(atCol, 0, sheet.colCount - 1);
    const actualCount = Math.min(count, sheet.colCount - 1, sheet.colCount - delAt);
    if (actualCount <= 0) return;

    this.runStructuralMutation(() => {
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

      this.remapSheetMerges(sheet, (ms) => remapMergesOnDeleteCols(ms, delAt, actualCount));

      this.rewriteAllWorkbookFormulas({
        kind: "delete-cols",
        sheetName: sheet.name,
        atCol: delAt,
        count: actualCount,
      });
      this.clampSelection();
    });
  }

  /**
   * Atomically grows or shrinks the active sheet grid dimensions.
   * Shrinking is clamped so cells containing values or formulas are never deleted.
   */
  resizeGrid(nextRowCount: number, nextColCount: number): void {
    const sheet = this.getActiveSheet();
    const content = getSheetContentBounds(sheet);
    const minRows = Math.max(1, content.maxRow + 1);
    const minCols = Math.max(1, content.maxCol + 1);
    const targetRows = clamp(Math.trunc(nextRowCount), minRows, MAX_ROWS);
    const targetCols = clamp(Math.trunc(nextColCount), minCols, MAX_COLS);
    if (targetRows === sheet.rowCount && targetCols === sheet.colCount) return;

    this.runStructuralMutation(() => {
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
      this.remapSheetMerges(sheet, (ms) => clampMergesToGrid(ms, targetRows, targetCols));
      this.clampSelection();
    });
  }

  moveRows(fromStart: number, count: number, toIndex: number): void {
    const sheet = this.getActiveSheet();
    if (count <= 0) return;
    const start = clamp(fromStart, 0, sheet.rowCount - 1);
    const actualCount = Math.min(count, sheet.rowCount - start);
    const target = clamp(toIndex, 0, sheet.rowCount);
    if (target >= start && target <= start + actualCount) return;

    this.runStructuralMutation(() => {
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

      this.remapSheetMerges(sheet, (ms) => remapMergesOnMoveRows(ms, start, actualCount, target));

      this.rewriteAllWorkbookFormulas({
        kind: "move-rows",
        sheetName: sheet.name,
        fromStart: start,
        count: actualCount,
        toIndex: target,
      });

      const destStart = target < start ? target : target - actualCount;
      this.activeCell = { row: destStart, col: 0 };
      this.selection = {
        start: { row: destStart, col: 0 },
        end: { row: destStart + actualCount - 1, col: sheet.colCount - 1 },
      };
    });
  }

  moveCols(fromStart: number, count: number, toIndex: number): void {
    const sheet = this.getActiveSheet();
    if (count <= 0) return;
    const start = clamp(fromStart, 0, sheet.colCount - 1);
    const actualCount = Math.min(count, sheet.colCount - start);
    const target = clamp(toIndex, 0, sheet.colCount);
    if (target >= start && target <= start + actualCount) return;

    this.runStructuralMutation(() => {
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

      this.remapSheetMerges(sheet, (ms) => remapMergesOnMoveCols(ms, start, actualCount, target));

      this.rewriteAllWorkbookFormulas({
        kind: "move-cols",
        sheetName: sheet.name,
        fromStart: start,
        count: actualCount,
        toIndex: target,
      });

      const destStart = target < start ? target : target - actualCount;
      this.activeCell = { row: 0, col: destStart };
      this.selection = {
        start: { row: 0, col: destStart },
        end: { row: sheet.rowCount - 1, col: destStart + actualCount - 1 },
      };
    });
  }

  moveRange(source: CellRange, destTopLeft: CellCoord): void {
    const sheet = this.getActiveSheet();
    const src = normalizeRange(source);
    const rows = src.end.row - src.start.row + 1;
    const cols = src.end.col - src.start.col + 1;
    const destRow = clamp(destTopLeft.row, 0, Math.max(0, sheet.rowCount - rows));
    const destCol = clamp(destTopLeft.col, 0, Math.max(0, sheet.colCount - cols));
    if (destRow === src.start.row && destCol === src.start.col) return;

    const beforeSel = this.captureSelection();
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

    this.activeCell = { row: destRow, col: destCol };
    this.selection = {
      start: { row: destRow, col: destCol },
      end: { row: destRow + rows - 1, col: destCol + cols - 1 },
    };
    this.history.push({
      kind: "cells",
      deltas,
      beforeSelection: beforeSel,
      afterSelection: this.captureSelection(),
    });
    this.dirty = true;
    const affected = this.engine.invalidateCells(this.workbook, changed);
    this.emit({ type: "cells", affectedCells: affected });
  }

  sortByColumn(
    col: number,
    direction: "asc" | "desc",
    opts?: { startRow?: number; endRow?: number },
  ): void {
    const sheet = this.getActiveSheet();
    const used = getSheetUsedBounds(sheet);
    const startRow = opts?.startRow ?? (sheet.frozenRows ?? 0);
    const endRow = opts?.endRow ?? used.maxRow;
    if (endRow <= startRow) return;

    // Pre-collect row values and raw cells
    const rowItems: Array<{
      origRow: number;
      sortVal: EvaluatedValue;
      cells: Array<{ col: number; data: CellData }>;
    }> = [];

    const rowMap = new Map<number, Array<{ col: number; data: CellData }>>();
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord || coord.row < startRow || coord.row > endRow) continue;
      let list = rowMap.get(coord.row);
      if (!list) {
        list = [];
        rowMap.set(coord.row, list);
      }
      list.push({ col: coord.col, data: cell });
    }

    for (let r = startRow; r <= endRow; r++) {
      rowItems.push({
        origRow: r,
        sortVal: this.engine.getValue(sheet, r, col),
        cells: rowMap.get(r) ?? [],
      });
    }

    const factor = direction === "asc" ? 1 : -1;
    rowItems.sort((a, b) => {
      const aEmpty = a.sortVal === null || a.sortVal === "";
      const bEmpty = b.sortVal === null || b.sortVal === "";
      // Always place blank rows at the bottom for clean tables
      if (aEmpty && bEmpty) return a.origRow - b.origRow;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      const cmp = compareValues(a.sortVal, b.sortVal);
      return cmp !== 0 ? cmp * factor : a.origRow - b.origRow;
    });

    this.runStructuralMutation(() => {
      // Remove cells in sorted row band
      for (const addr of Object.keys(sheet.cells)) {
        const coord = addressToCoord(addr);
        if (coord && coord.row >= startRow && coord.row <= endRow) {
          delete sheet.cells[addr];
        }
      }
      // Write back in sorted order, shifting intra-row relative references if needed
      for (let i = 0; i < rowItems.length; i++) {
        const destRow = startRow + i;
        const item = rowItems[i]!;
        const deltaRow = destRow - item.origRow;
        for (const { col: c, data } of item.cells) {
          const cloned = cloneCell(data)!;
          if (cloned.f && deltaRow !== 0) {
            cloned.f = shiftFormulaReferences(cloned.f, deltaRow, 0);
          }
          sheet.cells[coordToAddress(destRow, c)] = cloned;
        }
      }
    });
  }

  setActiveSheet(sheetId: string): void {
    if (!getSheetById(this.workbook, sheetId)) return;
    if (this.workbook.activeSheet === sheetId) return;
    this.workbook.activeSheet = sheetId;
    this.activeCell = { row: 0, col: 0 };
    this.selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } };
    this.emit({ type: "sheet" });
  }

  addSheet(name?: string, opts?: { rowCount?: number; colCount?: number; frozenRows?: number }): SheetData {
    const newName = uniqueSheetName(
      this.workbook,
      name ?? `Sheet ${this.workbook.sheets.length + 1}`,
    );
    const created = createEmptySheet(newName, opts);
    this.runStructuralMutation(() => {
      this.workbook.sheets.push(created);
      this.workbook.activeSheet = created.id;
      this.activeCell = { row: 0, col: 0 };
      this.selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } };
    }, "sheet");
    return created;
  }

  appendSheets(incoming: SheetData[]): SheetData[] {
    if (incoming.length === 0) return [];
    const added: SheetData[] = [];
    this.runStructuralMutation(() => {
      const usedIds = new Set(this.workbook.sheets.map((s) => s.id));
      for (const src of incoming) {
        const clone = structuredClone(src);
        while (!clone.id || usedIds.has(clone.id)) {
          clone.id = createEmptySheet().id;
        }
        usedIds.add(clone.id);
        clone.name = uniqueSheetName(this.workbook, clone.name);
        this.workbook.sheets.push(clone);
        added.push(clone);
      }
      if (added[0]) {
        this.workbook.activeSheet = added[0].id;
        this.activeCell = { row: 0, col: 0 };
        this.selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } };
      }
    }, "sheet");
    return added;
  }

  duplicateSheet(sheetId: string): SheetData | undefined {
    const source = getSheetById(this.workbook, sheetId);
    if (!source) return undefined;
    const copy = structuredClone(source);
    copy.id = createEmptySheet().id;
    copy.name = uniqueSheetName(this.workbook, `${source.name} copy`);
    this.runStructuralMutation(() => {
      const idx = this.workbook.sheets.findIndex((s) => s.id === sheetId);
      this.workbook.sheets.splice(idx + 1, 0, copy);
      this.workbook.activeSheet = copy.id;
      this.activeCell = { row: 0, col: 0 };
      this.selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } };
    }, "sheet");
    return copy;
  }

  renameSheet(sheetId: string, rawNewName: string): boolean {
    const sheet = getSheetById(this.workbook, sheetId);
    const trimmed = rawNewName.trim();
    if (!sheet || !trimmed || trimmed === sheet.name) return false;
    const collision = this.workbook.sheets.some(
      (s) => s.id !== sheetId && s.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (collision) return false;

    const oldName = sheet.name;
    this.runStructuralMutation(() => {
      sheet.name = trimmed;
      this.rewriteAllWorkbookFormulas({
        kind: "rename-sheet",
        oldName,
        newName: trimmed,
      });
    }, "sheet");
    return true;
  }

  deleteSheet(sheetId: string): boolean {
    if (this.workbook.sheets.length <= 1) return false;
    const idx = this.workbook.sheets.findIndex((s) => s.id === sheetId);
    if (idx === -1) return false;

    this.runStructuralMutation(() => {
      this.workbook.sheets.splice(idx, 1);
      if (this.workbook.activeSheet === sheetId) {
        const next = this.workbook.sheets[Math.max(0, idx - 1)]!;
        this.workbook.activeSheet = next.id;
        this.activeCell = { row: 0, col: 0 };
        this.selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } };
      }
    }, "sheet");
    return true;
  }

  undo(): boolean {
    const entry = this.history.popUndo();
    if (!entry) return false;
    if (entry.kind === "cells") {
      const changed: CellRefKey[] = [];
      for (let i = entry.deltas.length - 1; i >= 0; i--) {
        const d = entry.deltas[i]!;
        const sheet = getSheetById(this.workbook, d.sheetId);
        if (!sheet) continue;
        setCell(sheet, d.row, d.col, cloneCell(d.before));
        changed.push({ sheetId: d.sheetId, row: d.row, col: d.col });
      }
      this.restoreSelection(entry.beforeSelection);
      this.dirty = true;
      const affected = this.engine.invalidateCells(this.workbook, changed);
      this.emit({ type: "cells", affectedCells: affected });
      return true;
    }

    this.workbook = cloneWorkbook(entry.beforeWorkbook);
    this.restoreSelection(entry.beforeSelection);
    this.dirty = true;
    this.engine.rebuild(this.workbook);
    this.emit({ type: "structure" });
    return true;
  }

  redo(): boolean {
    const entry = this.history.popRedo();
    if (!entry) return false;
    if (entry.kind === "cells") {
      const changed: CellRefKey[] = [];
      for (const d of entry.deltas) {
        const sheet = getSheetById(this.workbook, d.sheetId);
        if (!sheet) continue;
        setCell(sheet, d.row, d.col, cloneCell(d.after));
        changed.push({ sheetId: d.sheetId, row: d.row, col: d.col });
      }
      this.restoreSelection(entry.afterSelection);
      this.dirty = true;
      const affected = this.engine.invalidateCells(this.workbook, changed);
      this.emit({ type: "cells", affectedCells: affected });
      return true;
    }

    this.workbook = cloneWorkbook(entry.afterWorkbook);
    this.restoreSelection(entry.afterSelection);
    this.dirty = true;
    this.engine.rebuild(this.workbook);
    this.emit({ type: "structure" });
    return true;
  }

  getSelectionSummary(): SelectionSummary {
    const sheet = this.getActiveSheet();
    const norm = normalizeRange(this.selection);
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
        const val = this.engine.getValue(sheet, coord.row, coord.col);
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
          const val = this.engine.getValue(sheet, r, c);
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

  findMatches(query: string, formatOptions?: FormatOptions): CellCoord[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const sheet = this.getActiveSheet();
    const matches: CellCoord[] = [];

    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (!coord) continue;
      const val = this.engine.getValue(sheet, coord.row, coord.col);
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

  private runStructuralMutation(
    fn: () => void,
    eventType: StoreEventType = "structure",
    skipFormulaRebuild = false,
  ): void {
    const beforeWb = cloneWorkbook(this.workbook);
    const beforeSel = this.captureSelection();
    fn();
    const afterWb = cloneWorkbook(this.workbook);
    const afterSel = this.captureSelection();
    this.history.push({
      kind: "snapshot",
      beforeWorkbook: beforeWb,
      afterWorkbook: afterWb,
      beforeSelection: beforeSel,
      afterSelection: afterSel,
    });
    this.dirty = true;
    if (!skipFormulaRebuild) {
      this.engine.rebuild(this.workbook);
    }
    this.emit({ type: eventType });
  }

  private rewriteAllWorkbookFormulas(change: StructuralChange): void {
    for (const s of this.workbook.sheets) {
      for (const cell of Object.values(s.cells)) {
        if (cell.f) {
          cell.f = rewriteFormulaForStructuralChange(cell.f, s.name, change);
        }
      }
    }
  }

  private ensureActiveSheet(): void {
    const active = getActiveSheet(this.workbook);
    this.workbook.activeSheet = active.id;
  }

  private clampSelection(): void {
    const sheet = this.getActiveSheet();
    this.activeCell = {
      row: clamp(this.activeCell.row, 0, sheet.rowCount - 1),
      col: clamp(this.activeCell.col, 0, sheet.colCount - 1),
    };
    this.selection = {
      start: {
        row: clamp(this.selection.start.row, 0, sheet.rowCount - 1),
        col: clamp(this.selection.start.col, 0, sheet.colCount - 1),
      },
      end: {
        row: clamp(this.selection.end.row, 0, sheet.rowCount - 1),
        col: clamp(this.selection.end.col, 0, sheet.colCount - 1),
      },
    };
  }

  private captureSelection(): SelectionSnapshot {
    return {
      sheetId: this.getActiveSheet().id,
      activeCell: { ...this.activeCell },
      selection: {
        start: { ...this.selection.start },
        end: { ...this.selection.end },
      },
    };
  }

  private restoreSelection(snap: SelectionSnapshot): void {
    if (getSheetById(this.workbook, snap.sheetId)) {
      this.workbook.activeSheet = snap.sheetId;
    }
    this.activeCell = { ...snap.activeCell };
    this.selection = {
      start: { ...snap.selection.start },
      end: { ...snap.selection.end },
    };
    this.clampSelection();
  }
}

function cloneCell(cell: CellData | undefined): CellData | undefined {
  return cell ? structuredClone(cell) : undefined;
}

function cellsEqual(
  a: CellData | undefined,
  b: CellData | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function detectNumericStep(cells: Array<CellData | undefined>): number | null {
  if (cells.length < 2) return null;
  const nums: number[] = [];
  for (const c of cells) {
    if (!c || c.f !== undefined || typeof c.v !== "number") return null;
    nums.push(c.v);
  }
  const step = nums[1]! - nums[0]!;
  for (let i = 2; i < nums.length; i++) {
    if (Math.abs(nums[i]! - nums[i - 1]! - step) > 1e-9) return null;
  }
  return step;
}
