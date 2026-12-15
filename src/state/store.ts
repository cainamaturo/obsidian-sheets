import { type FormatOptions } from "../format/formatter";
import { type ParseInputOptions } from "../format/parser";
import {
  FormulaEngine,
  type CellRefKey,
  type ExchangeRateProvider,
} from "../formula/graph";
import {
  UndoHistory,
  type SelectionSnapshot,
} from "../history/history";
import { normalizeRange } from "../model/address";
import {
  cloneWorkbook,
  getActiveSheet,
  getCell,
  getSheetById,
  setCell,
} from "../model/document";
import {
  findMergeAt,
  parseSheetMerges,
  rangesOverlap,
} from "../model/merges";
import {
  type BorderStyleKind,
  type CellAlign,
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
import type { StoreContext } from "./context";
import * as cellOps from "./ops/cells";
import * as clipboardOps from "./ops/clipboard";
import { cloneCell } from "./ops/helpers";
import * as mergeOps from "./ops/merges";
import * as queryOps from "./ops/query";
import * as selectionOps from "./ops/selection";
import * as sheetOps from "./ops/sheets";
import * as sortOps from "./ops/sort";
import * as structureOps from "./ops/structure";
import type {
  BorderPreset,
  InternalClipboardBlock,
  MergeMode,
  SelectionSummary,
  StoreEvent,
  StoreEventType,
  StoreListener,
} from "./types";

export type {
  BorderPreset,
  InternalClipboardBlock,
  MergeMode,
  SelectionSummary,
  StoreEvent,
  StoreEventType,
  StoreListener,
} from "./types";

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
  private readonly ctx: StoreContext;

  constructor(workbook: WorkbookData, rateProvider?: ExchangeRateProvider) {
    this.workbook = workbook;
    this.engine.setExchangeRateProvider(rateProvider);
    this.ensureActiveSheet();
    this.engine.rebuild(this.workbook);
    this.ctx = {
      getWorkbook: () => this.workbook,
      engine: this.engine,
      history: this.history,
      emit: (event) => this.emit(event),
      markDirty: () => {
        this.dirty = true;
      },
      getActiveSheet: () => this.getActiveSheet(),
      getActiveCell: () => this.getActiveCell(),
      getSelection: () => this.getSelection(),
      getRawSelection: () => this.getRawSelection(),
      setSelectionRaw: (active, selection) => {
        this.activeCell = active;
        this.selection = selection;
      },
      captureSelection: () => this.captureSelection(),
      clampSelection: () => this.clampSelection(),
      getCellData: (row, col, sheet) => this.getCellData(row, col, sheet),
      getEvaluatedValue: (row, col, sheet) => this.getEvaluatedValue(row, col, sheet),
      runStructuralMutation: (fn, eventType, skipFormulaRebuild) =>
        this.runStructuralMutation(fn, eventType, skipFormulaRebuild),
    };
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
    selectionOps.setSelection(this.ctx, active, anchor);
  }

  extendSelectionTo(target: CellCoord): void {
    selectionOps.extendSelectionTo(this.ctx, target);
  }

  selectRow(row: number, extend = false): void {
    selectionOps.selectRow(this.ctx, row, extend);
  }

  selectColumn(col: number, extend = false): void {
    selectionOps.selectColumn(this.ctx, col, extend);
  }

  selectAll(): void {
    selectionOps.selectAll(this.ctx);
  }

  setCellRaw(
    row: number,
    col: number,
    rawInput: string,
    parseOpts?: ParseInputOptions,
  ): void {
    cellOps.setCellRaw(this.ctx, row, col, rawInput, parseOpts);
  }

  clearRange(range?: CellRange, opts?: { clearStyles?: boolean }): void {
    cellOps.clearRange(this.ctx, range, opts);
  }

  updateRangeStyle(
    updater: (
      current: CellStyle | undefined,
      row: number,
      col: number,
    ) => CellStyle | undefined,
    range?: CellRange,
  ): void {
    cellOps.updateRangeStyle(this.ctx, updater, range);
  }

  adjustRangeDecimals(
    delta: -1 | 1,
    defaultDecimals: number,
    range?: CellRange,
  ): void {
    cellOps.adjustRangeDecimals(this.ctx, delta, defaultDecimals, range);
  }

  applyRangeBorders(
    preset: BorderPreset,
    style: BorderStyleKind,
    color?: ColorValue,
    range?: CellRange,
  ): void {
    cellOps.applyRangeBorders(this.ctx, preset, style, color, range);
  }

  copyRange(range?: CellRange): InternalClipboardBlock {
    return clipboardOps.copyRange(this.ctx, range);
  }

  pasteInternalBlock(
    targetStart: CellCoord,
    block: InternalClipboardBlock,
    sourceOrigin: CellCoord,
  ): void {
    clipboardOps.pasteInternalBlock(this.ctx, targetStart, block, sourceOrigin);
  }

  pasteTextMatrix(targetStart: CellCoord, matrix: string[][]): void {
    clipboardOps.pasteTextMatrix(this.ctx, targetStart, matrix);
  }

  /**
   * Drag-fill from sourceRange across targetRange.
   * Shifts relative formula references and detects linear numeric progressions.
   */
  fillRange(sourceRange: CellRange, targetRange: CellRange): void {
    clipboardOps.fillRange(this.ctx, sourceRange, targetRange);
  }

  setColumnWidth(col: number, width: number): void {
    structureOps.setColumnWidth(this.ctx, col, width);
  }

  setColumnFormat(col: number, format: CellFormat | undefined): void {
    structureOps.setColumnFormat(this.ctx, col, format);
  }

  setColumnAlign(col: number, align: CellAlign | undefined): void {
    structureOps.setColumnAlign(this.ctx, col, align);
  }

  setRowHeight(row: number, height: number | undefined): void {
    structureOps.setRowHeight(this.ctx, row, height);
  }

  /**
   * Preflights a merge operation without mutating state.
   * Returns `"would-discard"` if any target merge region contains 2+ populated cells.
   */
  checkMergeRange(
    mode: MergeMode = "all",
    range?: CellRange,
  ): "ok" | "noop" | "frozen-seam" | "would-discard" {
    return mergeOps.checkMergeRange(this.ctx, mode, range);
  }

  mergeRange(
    mode: MergeMode = "all",
    range?: CellRange,
  ): "ok" | "noop" | "frozen-seam" {
    return mergeOps.mergeRange(this.ctx, mode, range);
  }

  unmergeRange(range?: CellRange): boolean {
    return mergeOps.unmergeRange(this.ctx, range);
  }

  setFrozen(frozenRows?: number, frozenCols?: number): void {
    structureOps.setFrozen(this.ctx, frozenRows, frozenCols);
  }

  insertRows(atRow: number, count = 1): void {
    structureOps.insertRows(this.ctx, atRow, count);
  }

  deleteRows(atRow: number, count = 1): void {
    structureOps.deleteRows(this.ctx, atRow, count);
  }

  insertCols(atCol: number, count = 1): void {
    structureOps.insertCols(this.ctx, atCol, count);
  }

  deleteCols(atCol: number, count = 1): void {
    structureOps.deleteCols(this.ctx, atCol, count);
  }

  /**
   * Atomically grows or shrinks the active sheet grid dimensions.
   * Shrinking is clamped so cells containing values or formulas are never deleted.
   */
  resizeGrid(nextRowCount: number, nextColCount: number): void {
    structureOps.resizeGrid(this.ctx, nextRowCount, nextColCount);
  }

  moveRows(fromStart: number, count: number, toIndex: number): void {
    structureOps.moveRows(this.ctx, fromStart, count, toIndex);
  }

  moveCols(fromStart: number, count: number, toIndex: number): void {
    structureOps.moveCols(this.ctx, fromStart, count, toIndex);
  }

  moveRange(source: CellRange, destTopLeft: CellCoord): void {
    clipboardOps.moveRange(this.ctx, source, destTopLeft);
  }

  sortByColumn(
    col: number,
    direction: "asc" | "desc",
    opts?: { startRow?: number; endRow?: number },
  ): void {
    sortOps.sortByColumn(this.ctx, col, direction, opts);
  }

  setActiveSheet(sheetId: string): void {
    sheetOps.setActiveSheet(this.ctx, sheetId);
  }

  addSheet(name?: string, opts?: { rowCount?: number; colCount?: number; frozenRows?: number }): SheetData {
    return sheetOps.addSheet(this.ctx, name, opts);
  }

  appendSheets(incoming: SheetData[]): SheetData[] {
    return sheetOps.appendSheets(this.ctx, incoming);
  }

  duplicateSheet(sheetId: string): SheetData | undefined {
    return sheetOps.duplicateSheet(this.ctx, sheetId);
  }

  renameSheet(sheetId: string, rawNewName: string): boolean {
    return sheetOps.renameSheet(this.ctx, sheetId, rawNewName);
  }

  deleteSheet(sheetId: string): boolean {
    return sheetOps.deleteSheet(this.ctx, sheetId);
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
    return queryOps.getSelectionSummary(this.ctx);
  }

  findMatches(query: string, formatOptions?: FormatOptions): CellCoord[] {
    return queryOps.findMatches(this.ctx, query, formatOptions);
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

  private ensureActiveSheet(): void {
    const active = getActiveSheet(this.workbook);
    this.workbook.activeSheet = active.id;
  }

  private clampSelection(): void {
    selectionOps.clampSelection(this.ctx);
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
