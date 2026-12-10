import { App, Component, Platform, setIcon } from "obsidian";
import {
  formatCellValue,
  resolveEffectiveAlign,
  resolveEffectiveFormat,
  type FormatOptions,
} from "../format/formatter";
import { extractFormulaReferences } from "../formula/refs";
import { canonicalizeFormula, localizeFormula } from "../i18n/formulaAliases";
import { getActiveLocale, t } from "../i18n/index";
import { getLocaleMeta } from "../i18n/localeMeta";
import { parseTsv, serializeTsv } from "../io/tsv";
import {
  colIndexToLabel,
  coordToAddress,
  MAX_COLS,
  MAX_ROWS,
  normalizeRange,
} from "../model/address";
import {
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  getColumnMeta,
  getRowMeta,
  getSheetContentBounds,
  getSheetUsedBounds,
} from "../model/document";
import { parseSheetMerges } from "../model/merges";
import {
  isCellError,
  type CellCoord,
  type CellRange,
  type SheetData,
} from "../model/types";
import type { InternalClipboardBlock, WorkbookStore } from "../state/store";
import { renderCellDisplayContent } from "./cellContent";
import { applyCellVisualStyles } from "./cellStyles";

export interface GridCallbacks {
  getFormatOptions: () => FormatOptions;
  getSourcePath: () => string;
  getRowBaseHeight: () => number;
  getShowColumnHeaders?: () => boolean;
  getShowRowHeaders?: () => boolean;
  isLocalizedFormulas?: () => boolean;
  isReadOnly?: () => boolean;
  onZoomChange?: (zoom: number) => void;
  onEditStateChange?: (editing: {
    active: boolean;
    coord: CellCoord;
    value: string;
  }) => void;
  onFormulaReferencePick?: (ref: string) => void;
  onOpenCellMenu?: (evt: MouseEvent, coord: CellCoord) => void;
  onOpenColMenu?: (evt: MouseEvent, col: number) => void;
  onOpenRowMenu?: (evt: MouseEvent, row: number) => void;
  onRequestFind?: () => void;
}

const ROW_HEADER_WIDTH = 44;
const COL_HEADER_HEIGHT = 28;
const ADD_BTN_COL_WIDTH = 34;
const ADD_BTN_ROW_HEIGHT = 30;
const OVERSCAN_ROWS = 5;
const OVERSCAN_COLS = 2;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.0;
const ZOOM_STEP = 0.1;

let gridLabelCounter = 0;

export class VirtualGrid extends Component {
  private viewportEl: HTMLElement;
  private sizerEl: HTMLElement;
  private cornerLayerEl: HTMLElement;
  private cornerEl: HTMLElement;
  private colHeadersEl: HTMLElement;
  private frozenColHeadersEl: HTMLElement;
  private rowHeadersEl: HTMLElement;
  private frozenRowHeadersEl: HTMLElement;
  private cellsLayerEl: HTMLElement;
  private frozenRowsLayerEl: HTMLElement;
  private frozenColsLayerEl: HTMLElement;
  private frozenCornerLayerEl: HTMLElement;
  private refHighlightsEl: HTMLElement;
  private selectionEl: HTMLElement;
  private activeBoxEl: HTMLElement;
  private fillHandleEl: HTMLElement;
  private fillPreviewEl: HTMLElement;
  private resizeGuideEl: HTMLElement;
  private rowResizeGuideEl: HTMLElement;
  private dropColLineEl: HTMLElement;
  private dropRowLineEl: HTMLElement;
  private dragGhostEl: HTMLElement;
  private dragGhostBadgeEl: HTMLElement;
  private gridEdgeColEl: HTMLElement;
  private gridEdgeRowEl: HTMLElement;
  private gridEdgeCornerEl: HTMLElement;
  private gridResizePreviewEl: HTMLElement;
  private gridResizeBadgeEl: HTMLElement;
  private movePreviewEl: HTMLElement;
  private moveHandleEl: HTMLElement;
  private addColBtnEl: HTMLButtonElement;
  private addRowBtnEl: HTMLButtonElement;
  private editorEl: HTMLInputElement;

  private colOffsets = new Float64Array(0);
  private rowOffsets = new Float64Array(0);
  private totalWidth = 0;
  private totalHeight = 0;
  private zoom = 1;

  private renderedCells = new Map<string, HTMLElement>();
  private renderedColHeaders = new Map<number, HTMLElement>();
  private renderedRowHeaders = new Map<number, HTMLElement>();
  private tabScrollPositions = new Map<string, { top: number; left: number }>();
  private activeSheetId: string | null = null;

  private rafPending = false;
  private isEditing = false;
  private isComposing = false;
  private editCoord: CellCoord = { row: 0, col: 0 };
  private editOriginalValue = "";

  // Pointer drag state
  private dragMode:
    | "none"
    | "select"
    | "select-cols"
    | "select-rows"
    | "move-cols"
    | "move-rows"
    | "move-cells"
    | "resize-col"
    | "resize-row"
    | "grid-resize-cols"
    | "grid-resize-rows"
    | "grid-resize-both"
    | "fill"
    | "formula-pick" = "none";
  private dragGridMinRows = 1;
  private dragGridMinCols = 1;
  private dragGridTargetRows = 0;
  private dragGridTargetCols = 0;
  private dragMoveRange: { start: number; count: number } | null = null;
  private dragDropIndex = -1;
  private dragMovePointerOffset = 0;
  private dragMoveSpan = 0;
  private dragCellMoveSource: CellRange | null = null;
  private dragCellMoveOffset: CellCoord = { row: 0, col: 0 };
  private dragCellMoveDest: CellCoord | null = null;
  private formulaPickStart: CellCoord | null = null;
  private formulaPickInsertRange: { start: number; end: number } | null = null;
  private dragResizeCol = -1;
  private dragResizeStartX = 0;
  private dragResizeInitialWidth = DEFAULT_COL_WIDTH;
  private dragResizePreviewWidth = DEFAULT_COL_WIDTH;
  private dragResizeRow = -1;
  private dragResizeStartY = 0;
  private dragResizeInitialHeight = DEFAULT_ROW_HEIGHT;
  private dragResizePreviewHeight = DEFAULT_ROW_HEIGHT;
  private dragFillSource: CellRange | null = null;
  private dragFillTarget: CellRange | null = null;

  // Touch browse-first / long-press state
  private lastTapTime = 0;
  private lastTapKey = "";
  private longPressTimer: number | null = null;

  // Internal clipboard for preserving formulas & styles on copy/paste
  private internalClipboard: {
    origin: CellCoord;
    block: InternalClipboardBlock;
    tsv: string;
  } | null = null;

  private resizeObserver: ResizeObserver | null = null;

  constructor(
    private readonly containerEl: HTMLElement,
    private readonly app: App,
    private readonly store: WorkbookStore,
    private readonly callbacks: GridCallbacks,
  ) {
    super();

    const labelId = `os-grid-label-${++gridLabelCounter}`;
    this.containerEl.createSpan({
      cls: "os-sr-only",
      text: t("bar.gridAria"),
      attr: { id: labelId },
    });

    this.viewportEl = this.containerEl.createDiv({
      cls: "os-grid-viewport",
      attr: {
        tabindex: "0",
        role: "region",
        "aria-labelledby": labelId,
      },
    });

    this.sizerEl = this.viewportEl.createDiv({
      cls: "os-grid-sizer",
      attr: { role: "grid" },
    });

    this.cellsLayerEl = this.sizerEl.createDiv({ cls: "os-cells-layer" });
    this.frozenColsLayerEl = this.sizerEl.createDiv({ cls: "os-frozen-cols-layer" });
    this.frozenRowsLayerEl = this.sizerEl.createDiv({ cls: "os-frozen-rows-layer" });
    this.frozenCornerLayerEl = this.sizerEl.createDiv({ cls: "os-frozen-corner-layer" });
    this.refHighlightsEl = this.sizerEl.createDiv({ cls: "os-ref-highlights" });
    this.selectionEl = this.sizerEl.createDiv({ cls: "os-selection-box os-hidden" });
    this.fillPreviewEl = this.sizerEl.createDiv({ cls: "os-fill-preview os-hidden" });
    this.movePreviewEl = this.sizerEl.createDiv({ cls: "os-move-preview os-hidden" });
    this.resizeGuideEl = this.sizerEl.createDiv({ cls: "os-col-resize-guide os-hidden" });
    this.rowResizeGuideEl = this.sizerEl.createDiv({ cls: "os-row-resize-guide os-hidden" });
    this.dropColLineEl = this.sizerEl.createDiv({ cls: "os-drop-col-line os-hidden" });
    this.dropRowLineEl = this.sizerEl.createDiv({ cls: "os-drop-row-line os-hidden" });
    this.dragGhostEl = this.sizerEl.createDiv({ cls: "os-drag-ghost os-hidden" });
    this.dragGhostBadgeEl = this.dragGhostEl.createSpan({ cls: "os-drag-ghost-badge" });
    this.gridResizePreviewEl = this.sizerEl.createDiv({
      cls: "os-grid-resize-preview os-hidden",
    });
    this.gridResizeBadgeEl = this.sizerEl.createDiv({
      cls: "os-grid-resize-badge os-hidden",
    });
    this.gridEdgeColEl = this.sizerEl.createDiv({
      cls: "os-grid-edge-col",
      attr: { "aria-hidden": "true" },
    });
    this.gridEdgeRowEl = this.sizerEl.createDiv({
      cls: "os-grid-edge-row",
      attr: { "aria-hidden": "true" },
    });
    this.gridEdgeCornerEl = this.sizerEl.createDiv({
      cls: "os-grid-edge-corner",
      attr: { "aria-hidden": "true" },
    });
    this.activeBoxEl = this.sizerEl.createDiv({ cls: "os-active-box" });
    this.moveHandleEl = this.activeBoxEl.createDiv({
      cls: "os-move-handle",
      attr: { "aria-hidden": "true" },
    });
    this.fillHandleEl = this.activeBoxEl.createDiv({
      cls: "os-fill-handle",
      attr: { "aria-hidden": "true" },
    });

    this.colHeadersEl = this.sizerEl.createDiv({ cls: "os-col-headers" });
    this.frozenColHeadersEl = this.sizerEl.createDiv({ cls: "os-frozen-col-headers" });
    this.rowHeadersEl = this.sizerEl.createDiv({ cls: "os-row-headers" });
    this.frozenRowHeadersEl = this.sizerEl.createDiv({ cls: "os-frozen-row-headers" });

    this.addColBtnEl = this.colHeadersEl.createEl("button", {
      cls: "clickable-icon os-add-col-btn",
      attr: {
        type: "button",
        "aria-label": t("bar.addCol"),
        "data-tooltip-position": "bottom",
      },
    });
    const addColIcon = this.addColBtnEl.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(addColIcon, "plus");

    this.addRowBtnEl = this.rowHeadersEl.createEl("button", {
      cls: "clickable-icon os-add-row-btn",
      attr: {
        type: "button",
        "aria-label": t("bar.addRow"),
        "data-tooltip-position": "right",
      },
    });
    const addRowIcon = this.addRowBtnEl.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(addRowIcon, "plus");

    this.cornerLayerEl = this.sizerEl.createDiv({ cls: "os-corner-layer" });
    this.cornerEl = this.cornerLayerEl.createDiv({
      cls: "os-corner",
      attr: {
        role: "button",
        "aria-label": t("bar.selAll"),
      },
    });

    this.editorEl = this.sizerEl.createEl("input", {
      type: "text",
      cls: "os-cell-editor os-hidden",
      attr: {
        "aria-label": t("bar.cellEd"),
        autocomplete: "off",
        spellcheck: "false",
      },
    });
  }

  override onload(): void {
    this.activeSheetId = this.store.getActiveSheet().id;
    this.bindEvents();
    this.rebuildMetrics();
    this.renderVisible(true);

    const unsubscribe = this.store.subscribe((evt) => {
      if (evt.type === "structure" || evt.type === "sheet" || evt.type === "reset") {
        if (this.isEditing) this.cancelEdit();
        const prevSheetId = this.activeSheetId;
        const nextSheetId = this.store.getActiveSheet().id;
        const switchedTab = prevSheetId !== null && prevSheetId !== nextSheetId;
        if (evt.type === "reset") {
          this.tabScrollPositions.clear();
        } else if (switchedTab) {
          this.tabScrollPositions.set(prevSheetId, {
            top: this.viewportEl.scrollTop,
            left: this.viewportEl.scrollLeft,
          });
        }
        this.activeSheetId = nextSheetId;
        this.rebuildMetrics();
        this.clearRenderedCaches();
        if (switchedTab || evt.type === "reset") {
          const saved = this.tabScrollPositions.get(nextSheetId);
          this.viewportEl.scrollTop = saved?.top ?? 0;
          this.viewportEl.scrollLeft = saved?.left ?? 0;
        }
        this.renderVisible(true);
      } else if (evt.type === "cells") {
        this.refreshRenderedCells();
        this.updateSelectionOverlay();
      } else if (evt.type === "selection") {
        this.updateSelectionOverlay();
        this.updateHeaderHighlights();
      }
    });
    this.register(unsubscribe);

    this.resizeObserver = new ResizeObserver(() => {
      this.scheduleRender();
    });
    this.resizeObserver.observe(this.containerEl);
    this.resizeObserver.observe(this.viewportEl);
    this.scheduleRender();
    this.register(() => {
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
      this.clearLongPress();
    });
  }

  focus(): void {
    if (this.isEditing) {
      this.editorEl.focus();
    } else {
      this.viewportEl.focus({ preventScroll: true });
    }
  }

  refreshAll(): void {
    this.rebuildMetrics();
    this.clearRenderedCaches();
    this.renderVisible(true);
  }

  getZoom(): number {
    return this.zoom;
  }

  setZoom(nextZoom: number): void {
    const snapped = Math.round(clamp(nextZoom, MIN_ZOOM, MAX_ZOOM) * 10) / 10;
    if (snapped === this.zoom) return;
    const prevZoom = this.zoom;
    const scrollRatioX =
      this.totalWidth > 0 ? this.viewportEl.scrollLeft / this.totalWidth : 0;
    const scrollRatioY =
      this.totalHeight > 0 ? this.viewportEl.scrollTop / this.totalHeight : 0;

    this.zoom = snapped;
    this.rebuildMetrics();
    if (prevZoom > 0) {
      this.viewportEl.scrollLeft = Math.round(scrollRatioX * this.totalWidth);
      this.viewportEl.scrollTop = Math.round(scrollRatioY * this.totalHeight);
    }
    this.renderVisible(false);
    this.callbacks.onZoomChange?.(this.zoom);
  }

  stepZoom(deltaSteps: number): void {
    this.setZoom(this.zoom + deltaSteps * ZOOM_STEP);
  }

  resetZoom(): void {
    this.setZoom(1);
  }

  private isQuickFontSizeEnabled(): boolean {
    const vault = this.app.vault as unknown as {
      getConfig?: (key: string) => unknown;
    };
    return vault.getConfig?.("baseFontSizeAction") !== false;
  }

  isCurrentlyEditing(): boolean {
    return this.isEditing;
  }

  getEditingValue(): string {
    return this.editorEl.value;
  }

  setEditingValueFromExternal(value: string): void {
    if (!this.isEditing) {
      this.startEdit(this.store.getActiveCell(), value);
    } else {
      this.editorEl.value = value;
      this.renderFormulaRefHighlights();
    }
  }

  private getDisplayRawInput(row: number, col: number): string {
    const raw = this.store.getRawInputText(row, col);
    if (this.callbacks.isLocalizedFormulas?.() && raw.startsWith("=")) {
      return localizeFormula(raw, getActiveLocale());
    }
    return raw;
  }

  insertTextIntoEditor(snippet: string): void {
    if (!this.isEditing) {
      const active = this.store.getActiveCell();
      const current = this.getDisplayRawInput(active.row, active.col);
      this.startEdit(active, current + snippet);
      return;
    }
    const start = this.editorEl.selectionStart ?? this.editorEl.value.length;
    const end = this.editorEl.selectionEnd ?? this.editorEl.value.length;
    const next =
      this.editorEl.value.slice(0, start) +
      snippet +
      this.editorEl.value.slice(end);
    this.editorEl.value = next;
    const caret = start + snippet.length;
    this.editorEl.setSelectionRange(caret, caret);
    this.editorEl.focus();
    this.notifyEditState();
  }

  private isReadOnly(): boolean {
    return this.callbacks.isReadOnly?.() === true;
  }

  startEdit(coord?: CellCoord, overrideText?: string): void {
    if (this.isReadOnly()) return;
    const rawTarget = coord ?? this.store.getActiveCell();
    const merged = this.store.getMergeAt(rawTarget.row, rawTarget.col);
    const target = merged ? { ...merged.start } : rawTarget;
    this.store.setSelection(target);
    this.scrollCellIntoView(target);

    const displayOriginal = this.getDisplayRawInput(target.row, target.col);
    const raw = overrideText !== undefined ? overrideText : displayOriginal;

    this.isEditing = true;
    this.editCoord = { ...target };
    this.editOriginalValue = displayOriginal;

    this.positionEditor(target);
    this.editorEl.value = raw;
    this.editorEl.removeClass("os-hidden");
    this.editorEl.focus();
    const len = raw.length;
    this.editorEl.setSelectionRange(len, len);
    this.renderFormulaRefHighlights();
    this.notifyEditState();
  }

  commitEdit(moveDir?: "down" | "up" | "right" | "left"): void {
    if (!this.isEditing) return;
    const nextVal = this.editorEl.value;
    const coord = { ...this.editCoord };
    this.isEditing = false;
    this.editorEl.addClass("os-hidden");
    this.refHighlightsEl.empty();

    if (nextVal !== this.editOriginalValue) {
      const loc = getActiveLocale();
      const canonical =
        this.callbacks.isLocalizedFormulas?.() && nextVal.trimStart().startsWith("=")
          ? canonicalizeFormula(nextVal, loc)
          : nextVal;
      this.store.setCellRaw(coord.row, coord.col, canonical, {
        decimalSep: getLocaleMeta(loc).decimalSep,
      });
    }

    this.notifyEditState();

    if (moveDir) {
      const dr = moveDir === "down" ? 1 : moveDir === "up" ? -1 : 0;
      const dc = moveDir === "right" ? 1 : moveDir === "left" ? -1 : 0;
      this.moveActiveCell(dr, dc, false);
    }
    this.viewportEl.focus({ preventScroll: true });
  }

  cancelEdit(): void {
    if (!this.isEditing) return;
    this.isEditing = false;
    this.editorEl.addClass("os-hidden");
    this.refHighlightsEl.empty();
    this.notifyEditState();
    this.viewportEl.focus({ preventScroll: true });
  }

  private getRowHeaderWidth(): number {
    if (this.isReadOnly()) return 0;
    return this.callbacks.getShowRowHeaders?.() === false
      ? 0
      : Math.round(ROW_HEADER_WIDTH * this.zoom);
  }

  private getColHeaderHeight(): number {
    if (this.isReadOnly()) return 0;
    return this.callbacks.getShowColumnHeaders?.() === false
      ? 0
      : Math.round(COL_HEADER_HEIGHT * this.zoom);
  }

  scrollCellIntoView(coord: CellCoord): void {
    const sheet = this.store.getActiveSheet();
    const frozenRows = sheet.frozenRows ?? 0;
    const frozenCols = sheet.frozenCols ?? 0;
    const rowHdrW = this.getRowHeaderWidth();
    const colHdrH = this.getColHeaderHeight();

    const merged = this.store.getMergeAt(coord.row, coord.col);
    const r0 = merged ? merged.start.row : coord.row;
    const r1 = merged ? merged.end.row : coord.row;
    const c0 = merged ? merged.start.col : coord.col;
    const c1 = merged ? merged.end.col : coord.col;

    const x = this.getColLeft(c0);
    const w = this.getColLeft(c1) + this.getColWidth(c1) - x;
    const y = this.getRowTop(r0);
    const h = this.getRowTop(r1) + this.getRowHeight(r1) - y;

    const frozenW = frozenCols > 0 ? this.getColLeft(frozenCols) : 0;
    const frozenH = frozenRows > 0 ? this.getRowTop(frozenRows) : 0;

    const viewW = this.viewportEl.clientWidth - rowHdrW;
    const viewH = this.viewportEl.clientHeight - colHdrH;

    if (coord.col >= frozenCols) {
      if (x < this.viewportEl.scrollLeft + frozenW) {
        this.viewportEl.scrollLeft = Math.max(0, x - frozenW);
      } else if (x + w > this.viewportEl.scrollLeft + viewW) {
        this.viewportEl.scrollLeft = Math.max(0, x + w - viewW);
      }
    }

    if (coord.row >= frozenRows) {
      if (y < this.viewportEl.scrollTop + frozenH) {
        this.viewportEl.scrollTop = Math.max(0, y - frozenH);
      } else if (y + h > this.viewportEl.scrollTop + viewH) {
        this.viewportEl.scrollTop = Math.max(0, y + h - viewH);
      }
    }
  }

  autoFitColumn(col: number): void {
    const sheet = this.store.getActiveSheet();
    const used = getSheetUsedBounds(sheet);
    const maxSampleRow = Math.min(used.maxRow, 500);
    const fmtOpts = this.callbacks.getFormatOptions();
    const colMeta = getColumnMeta(sheet, col);

    let maxChars = colIndexToLabel(col).length + 2;
    for (let r = 0; r <= maxSampleRow; r++) {
      const cell = this.store.getCellData(r, col, sheet);
      const val = this.store.getEvaluatedValue(r, col, sheet);
      if (val === null && !cell) continue;
      const fmt = resolveEffectiveFormat(cell?.s, colMeta);
      const text = formatCellValue(val, fmt, fmtOpts);
      if (text.length > maxChars) maxChars = text.length;
    }

    const width = Math.max(72, Math.min(420, Math.round(maxChars * 8.2 + 24)));
    this.store.setColumnWidth(col, width);
  }

  async copySelectionToClipboard(cut = false): Promise<void> {
    const range = this.store.getSelection();
    const sheet = this.store.getActiveSheet();
    const fmtOpts = this.callbacks.getFormatOptions();
    const block = this.store.copyRange(range);

    const rows: string[][] = [];
    for (let r = range.start.row; r <= range.end.row; r++) {
      const outRow: string[] = [];
      for (let c = range.start.col; c <= range.end.col; c++) {
        const cell = this.store.getCellData(r, c, sheet);
        const fmt = resolveEffectiveFormat(cell?.s, getColumnMeta(sheet, c));
        const val = this.store.getEvaluatedValue(r, c, sheet);
        outRow.push(formatCellValue(val, fmt, fmtOpts));
      }
      rows.push(outRow);
    }

    const tsv = serializeTsv(rows);
    this.internalClipboard = {
      origin: { ...range.start },
      block,
      tsv,
    };

    try {
      await this.viewportEl.win.navigator.clipboard.writeText(tsv);
    } catch {
      // Clipboard API may be unavailable in restricted contexts; internal paste still works.
    }

    if (cut && !this.isReadOnly()) {
      this.store.clearRange(range, { clearStyles: false });
    }
  }

  async pasteFromClipboard(): Promise<void> {
    if (this.isReadOnly()) return;
    let text = "";
    try {
      text = await this.viewportEl.win.navigator.clipboard.readText();
    } catch {
      text = this.internalClipboard?.tsv ?? "";
    }

    const target = this.store.getActiveCell();
    if (
      this.internalClipboard &&
      (text === "" || text === this.internalClipboard.tsv)
    ) {
      this.store.pasteInternalBlock(
        target,
        this.internalClipboard.block,
        this.internalClipboard.origin,
      );
      return;
    }

    if (!text) return;
    const matrix = parseTsv(text);
    this.store.pasteTextMatrix(target, matrix);
  }

  private bindEvents(): void {
    this.registerDomEvent(
      this.viewportEl,
      "scroll",
      () => {
        if (this.activeSheetId) {
          this.tabScrollPositions.set(this.activeSheetId, {
            top: this.viewportEl.scrollTop,
            left: this.viewportEl.scrollLeft,
          });
        }
        this.scheduleRender();
      },
      { passive: true },
    );

    this.registerDomEvent(
      this.viewportEl,
      "wheel",
      (evt) => {
        if (
          (evt.ctrlKey || evt.metaKey) &&
          evt.deltaY !== 0 &&
          this.isQuickFontSizeEnabled()
        ) {
          evt.preventDefault();
          evt.stopPropagation();
          this.stepZoom(evt.deltaY < 0 ? 1 : -1);
        }
      },
      { passive: false },
    );

    this.registerDomEvent(this.cornerEl, "click", () => {
      this.commitEdit();
      this.store.selectAll();
      this.viewportEl.focus({ preventScroll: true });
    });

    this.registerDomEvent(this.addColBtnEl, "click", (evt) => {
      evt.stopPropagation();
      this.commitEdit();
      const nextCol = this.store.getActiveSheet().colCount;
      this.store.insertCols(nextCol, 1);
      this.store.setSelection({ row: this.store.getActiveCell().row, col: nextCol });
      this.scrollCellIntoView({ row: this.store.getActiveCell().row, col: nextCol });
    });

    this.registerDomEvent(this.addRowBtnEl, "click", (evt) => {
      evt.stopPropagation();
      this.commitEdit();
      const nextRow = this.store.getActiveSheet().rowCount;
      this.store.insertRows(nextRow, 1);
      this.store.setSelection({ row: nextRow, col: this.store.getActiveCell().col });
      this.scrollCellIntoView({ row: nextRow, col: this.store.getActiveCell().col });
    });

    this.registerDomEvent(this.viewportEl, "pointerdown", (evt) => {
      this.handlePointerDown(evt);
    });

    this.registerDomEvent(this.viewportEl.win, "pointermove", (evt) => {
      this.handlePointerMove(evt);
    });

    this.registerDomEvent(this.viewportEl.win, "pointerup", () => {
      this.handlePointerUp();
    });

    this.registerDomEvent(this.viewportEl, "dblclick", (evt) => {
      if (this.isReadOnly()) return;
      const target = getEventElement(evt);
      if (!target) return;

      const resizeEl = target.closest(".os-col-resize");
      if (resizeEl) {
        const col = Number.parseInt(resizeEl.getAttribute("data-col") ?? "-1", 10);
        if (col >= 0) this.autoFitColumn(col);
        return;
      }

      const rowResizeEl = target.closest(".os-row-resize");
      if (rowResizeEl) {
        const row = Number.parseInt(rowResizeEl.getAttribute("data-row") ?? "-1", 10);
        if (row >= 0) this.store.setRowHeight(row, undefined);
        return;
      }

      const cellEl = target.closest(".os-cell");
      if (cellEl) {
        const coord = this.readCellDataset(cellEl);
        if (coord) this.startEdit(coord);
      }
    });

    this.registerDomEvent(this.viewportEl, "contextmenu", (evt) => {
      const target = getEventElement(evt);
      if (!target) return;

      const colHdr = target.closest(".os-col-header");
      if (colHdr) {
        if (this.isReadOnly()) return;
        evt.preventDefault();
        const col = Number.parseInt(colHdr.getAttribute("data-col") ?? "-1", 10);
        if (col >= 0) {
          const sheet = this.store.getActiveSheet();
          const sel = this.store.getSelection();
          const inFullColSel =
            sel.start.row === 0 &&
            sel.end.row === sheet.rowCount - 1 &&
            col >= sel.start.col &&
            col <= sel.end.col;
          if (!inFullColSel) this.store.selectColumn(col);
          this.callbacks.onOpenColMenu?.(evt, col);
        }
        return;
      }

      const rowHdr = target.closest(".os-row-header");
      if (rowHdr) {
        if (this.isReadOnly()) return;
        evt.preventDefault();
        const row = Number.parseInt(rowHdr.getAttribute("data-row") ?? "-1", 10);
        if (row >= 0) {
          const sheet = this.store.getActiveSheet();
          const sel = this.store.getSelection();
          const inFullRowSel =
            sel.start.col === 0 &&
            sel.end.col === sheet.colCount - 1 &&
            row >= sel.start.row &&
            row <= sel.end.row;
          if (!inFullRowSel) this.store.selectRow(row);
          this.callbacks.onOpenRowMenu?.(evt, row);
        }
        return;
      }

      const cellEl = target.closest(".os-cell");
      if (cellEl) {
        evt.preventDefault();
        const coord = this.readCellDataset(cellEl);
        if (coord) {
          const sel = this.store.getSelection();
          if (
            coord.row < sel.start.row ||
            coord.row > sel.end.row ||
            coord.col < sel.start.col ||
            coord.col > sel.end.col
          ) {
            this.store.setSelection(coord);
          }
          this.callbacks.onOpenCellMenu?.(evt, coord);
        }
      }
    });

    this.registerDomEvent(this.viewportEl, "keydown", (evt) => {
      if (this.isEditing) return;
      this.handleGridKeyDown(evt);
    });

    // Inline editor events (with IME composition safety)
    this.registerDomEvent(this.editorEl, "compositionstart", () => {
      this.isComposing = true;
    });
    this.registerDomEvent(this.editorEl, "compositionend", () => {
      this.isComposing = false;
      this.notifyEditState();
    });
    this.registerDomEvent(this.editorEl, "input", () => {
      this.renderFormulaRefHighlights();
      this.notifyEditState();
    });
    this.registerDomEvent(this.editorEl, "keydown", (evt) => {
      if (this.isComposing) return;
      if (evt.key === "Enter") {
        evt.preventDefault();
        this.commitEdit(evt.shiftKey ? "up" : "down");
      } else if (evt.key === "Tab") {
        evt.preventDefault();
        this.commitEdit(evt.shiftKey ? "left" : "right");
      } else if (evt.key === "Escape") {
        evt.preventDefault();
        this.cancelEdit();
      }
    });
    this.registerDomEvent(this.editorEl, "blur", (evt) => {
      if (!this.isEditing) return;
      // Keep edit open if focus moved to formula bar or mobile formula keys
      const related = asElement(evt.relatedTarget);
      if (
        related &&
        (related.closest(".os-formula-bar") || related.closest(".os-mobile-bar"))
      ) {
        return;
      }
      this.commitEdit();
    });
  }

  private handlePointerDown(evt: PointerEvent): void {
    const target = getEventElement(evt);
    if (!target) return;
    if (evt.button !== 0 && evt.pointerType === "mouse") return;

    // Don't intercept clicks inside inline editor or links
    if (target === this.editorEl || target.closest(".os-cell-link")) {
      return;
    }

    const readOnly = this.isReadOnly();

    // Desktop-only grid outer-edge / corner drag to add or trim rows & columns
    if (
      !readOnly &&
      !Platform.isMobile &&
      evt.pointerType !== "touch" &&
      (target === this.gridEdgeColEl ||
        target === this.gridEdgeRowEl ||
        target === this.gridEdgeCornerEl)
    ) {
      evt.preventDefault();
      this.commitEdit();
      const sheet = this.store.getActiveSheet();
      const bounds = getSheetContentBounds(sheet);
      this.dragGridMinRows = Math.max(1, bounds.maxRow + 1);
      this.dragGridMinCols = Math.max(1, bounds.maxCol + 1);
      this.dragGridTargetRows = sheet.rowCount;
      this.dragGridTargetCols = sheet.colCount;
      this.dragMode =
        target === this.gridEdgeColEl
          ? "grid-resize-cols"
          : target === this.gridEdgeRowEl
            ? "grid-resize-rows"
            : "grid-resize-both";
      this.updateGridResizePreview(false);
      return;
    }

    // Move-cells handle drag (top border strip of active selection)
    if (!readOnly && target === this.moveHandleEl) {
      evt.preventDefault();
      const sel = this.store.getSelection();
      this.dragMode = "move-cells";
      this.dragCellMoveSource = sel;
      this.dragCellMoveOffset = { row: 0, col: 0 };
      this.dragCellMoveDest = { ...sel.start };
      this.updateMoveCellsPreview();
      return;
    }

    // Fill handle drag
    if (!readOnly && target === this.fillHandleEl) {
      evt.preventDefault();
      this.dragMode = "fill";
      this.dragFillSource = this.store.getSelection();
      this.dragFillTarget = { ...this.dragFillSource };
      return;
    }

    // Column resize drag
    const resizeEl = target.closest(".os-col-resize");
    if (!readOnly && resizeEl) {
      evt.preventDefault();
      const col = Number.parseInt(resizeEl.getAttribute("data-col") ?? "-1", 10);
      if (col >= 0) {
        const sheet = this.store.getActiveSheet();
        this.dragMode = "resize-col";
        this.dragResizeCol = col;
        this.dragResizeStartX = evt.clientX;
        this.dragResizeInitialWidth =
          getColumnMeta(sheet, col)?.width ?? DEFAULT_COL_WIDTH;
        this.dragResizePreviewWidth = this.dragResizeInitialWidth;
        this.updateResizeGuide();
      }
      return;
    }

    // Row resize drag
    const rowResizeEl = target.closest(".os-row-resize");
    if (!readOnly && rowResizeEl) {
      evt.preventDefault();
      const row = Number.parseInt(rowResizeEl.getAttribute("data-row") ?? "-1", 10);
      if (row >= 0) {
        const sheet = this.store.getActiveSheet();
        this.dragMode = "resize-row";
        this.dragResizeRow = row;
        this.dragResizeStartY = evt.clientY;
        this.dragResizeInitialHeight =
          getRowMeta(sheet, row)?.height ?? this.callbacks.getRowBaseHeight();
        this.dragResizePreviewHeight = this.dragResizeInitialHeight;
        this.updateRowResizeGuide();
      }
      return;
    }

    // Column header click: drag unselected -> select multiple cols; drag selected -> reorder cols
    const colHdr = target.closest(".os-col-header");
    if (colHdr) {
      const col = Number.parseInt(colHdr.getAttribute("data-col") ?? "-1", 10);
      if (col >= 0) {
        evt.preventDefault();
        this.commitEdit();
        const sheet = this.store.getActiveSheet();
        const sel = this.store.getSelection();
        const fullColsSelected =
          sel.start.row === 0 &&
          sel.end.row === sheet.rowCount - 1 &&
          col >= sel.start.col &&
          col <= sel.end.col;

        if (!readOnly && !evt.shiftKey && fullColsSelected) {
          this.dragMode = "move-cols";
          const start = sel.start.col;
          const count = sel.end.col - sel.start.col + 1;
          this.dragMoveRange = { start, count };
          this.dragDropIndex = start;
          const rect = this.viewportEl.getBoundingClientRect();
          const rowHdrW = this.getRowHeaderWidth();
          const colHdrH = this.getColHeaderHeight();
          const bandStart = this.getColLeft(start);
          const bandSpan = (this.colOffsets[start + count] ?? 0) - bandStart;
          const contentX = evt.clientX - rect.left + this.viewportEl.scrollLeft - rowHdrW;
          this.dragMovePointerOffset = contentX - bandStart;
          this.dragMoveSpan = bandSpan;
          this.dragGhostBadgeEl.setText(
            count === 1
              ? colIndexToLabel(start)
              : `${colIndexToLabel(start)}–${colIndexToLabel(start + count - 1)}`,
          );
          this.dragGhostEl.removeClass("os-hidden", "os-drag-ghost-row");
          this.dragGhostEl.addClass("os-drag-ghost-col");
          this.dragGhostEl.setCssProps({
            "--os-x": `${rowHdrW + bandStart}px`,
            "--os-y": "0px",
            "--os-w": `${bandSpan}px`,
            "--os-h": `${colHdrH + this.totalHeight}px`,
          });
          this.viewportEl.addClass("os-is-dragging", "os-is-reordering");
          this.updateColDropIndicator();
          this.applyReorderVisuals();
        } else {
          this.store.selectColumn(col, evt.shiftKey);
          this.dragMode = "select-cols";
        }
        this.viewportEl.focus({ preventScroll: true });
      }
      return;
    }

    // Row header click: drag unselected -> select multiple rows; drag selected -> reorder rows
    const rowHdr = target.closest(".os-row-header");
    if (rowHdr) {
      const row = Number.parseInt(rowHdr.getAttribute("data-row") ?? "-1", 10);
      if (row >= 0) {
        evt.preventDefault();
        this.commitEdit();
        const sheet = this.store.getActiveSheet();
        const sel = this.store.getSelection();
        const fullRowsSelected =
          sel.start.col === 0 &&
          sel.end.col === sheet.colCount - 1 &&
          row >= sel.start.row &&
          row <= sel.end.row;

        if (!readOnly && !evt.shiftKey && fullRowsSelected) {
          this.dragMode = "move-rows";
          const start = sel.start.row;
          const count = sel.end.row - sel.start.row + 1;
          this.dragMoveRange = { start, count };
          this.dragDropIndex = start;
          const rect = this.viewportEl.getBoundingClientRect();
          const rowHdrW = this.getRowHeaderWidth();
          const colHdrH = this.getColHeaderHeight();
          const bandStart = this.getRowTop(start);
          const bandSpan = (this.rowOffsets[start + count] ?? 0) - bandStart;
          const contentY = evt.clientY - rect.top + this.viewportEl.scrollTop - colHdrH;
          this.dragMovePointerOffset = contentY - bandStart;
          this.dragMoveSpan = bandSpan;
          this.dragGhostBadgeEl.setText(
            count === 1 ? String(start + 1) : `${start + 1}–${start + count}`,
          );
          this.dragGhostEl.removeClass("os-hidden", "os-drag-ghost-col");
          this.dragGhostEl.addClass("os-drag-ghost-row");
          this.dragGhostEl.setCssProps({
            "--os-x": "0px",
            "--os-y": `${colHdrH + bandStart}px`,
            "--os-w": `${rowHdrW + this.totalWidth}px`,
            "--os-h": `${bandSpan}px`,
          });
          this.viewportEl.addClass("os-is-dragging", "os-is-reordering");
          this.updateRowDropIndicator();
          this.applyReorderVisuals();
        } else {
          this.store.selectRow(row, evt.shiftKey);
          this.dragMode = "select-rows";
        }
        this.viewportEl.focus({ preventScroll: true });
      }
      return;
    }

    // Cell click/tap
    const cellEl = target.closest(".os-cell");
    if (!cellEl) return;
    if (readOnly) return;
    const coord = this.readCellDataset(cellEl);
    if (!coord) return;

    // Formula click/drag-to-reference while editing a formula!
    if (this.isEditing && this.editorEl.value.trim().startsWith("=")) {
      evt.preventDefault();
      const ref = coordToAddress(coord.row, coord.col);
      const start = this.editorEl.selectionStart ?? this.editorEl.value.length;
      const end = this.editorEl.selectionEnd ?? this.editorEl.value.length;
      const next =
        this.editorEl.value.slice(0, start) +
        ref +
        this.editorEl.value.slice(end);
      this.editorEl.value = next;
      const newEnd = start + ref.length;
      this.editorEl.setSelectionRange(newEnd, newEnd);
      this.editorEl.focus();
      this.formulaPickStart = { ...coord };
      this.formulaPickInsertRange = { start, end: newEnd };
      this.dragMode = "formula-pick";
      this.renderFormulaRefHighlights();
      this.notifyEditState();
      this.callbacks.onFormulaReferencePick?.(ref);
      return;
    }

    if (this.isEditing) {
      this.commitEdit();
    }

    if (evt.shiftKey) {
      this.store.extendSelectionTo(coord);
    } else {
      this.store.setSelection(coord);
    }

    // Touch browse-first: single tap selects without keyboard; double tap edits; long-press opens menu
    if (evt.pointerType === "touch" || Platform.isMobile) {
      if (readOnly) return;
      const now = Date.now();
      const key = `${coord.row},${coord.col}`;
      if (key === this.lastTapKey && now - this.lastTapTime < 350) {
        this.lastTapTime = 0;
        this.clearLongPress();
        this.startEdit(coord);
        return;
      }
      this.lastTapKey = key;
      this.lastTapTime = now;

      this.clearLongPress();
      const syntheticMouse = evt;
      this.longPressTimer = window.setTimeout(() => {
        this.longPressTimer = null;
        this.callbacks.onOpenCellMenu?.(syntheticMouse, coord);
      }, 520);
      return;
    }

    this.dragMode = "select";
    this.viewportEl.focus({ preventScroll: true });
  }

  private handlePointerMove(evt: PointerEvent): void {
    if (this.longPressTimer !== null) {
      this.clearLongPress();
    }

    if (this.dragMode === "none") return;

    if (this.dragMode === "resize-col") {
      const delta = (evt.clientX - this.dragResizeStartX) / this.zoom;
      const nextWidth = Math.round(
        clamp(this.dragResizeInitialWidth + delta, 48, 800),
      );
      if (nextWidth !== this.dragResizePreviewWidth) {
        this.dragResizePreviewWidth = nextWidth;
        this.applyLiveColumnResizePreview();
      }
      return;
    }

    if (this.dragMode === "resize-row") {
      const delta = (evt.clientY - this.dragResizeStartY) / this.zoom;
      const nextHeight = Math.round(
        clamp(this.dragResizeInitialHeight + delta, 22, 400),
      );
      if (nextHeight !== this.dragResizePreviewHeight) {
        this.dragResizePreviewHeight = nextHeight;
        this.applyLiveRowResizePreview();
      }
      return;
    }

    if (
      this.dragMode === "grid-resize-cols" ||
      this.dragMode === "grid-resize-rows" ||
      this.dragMode === "grid-resize-both"
    ) {
      const sheet = this.store.getActiveSheet();
      const rect = this.viewportEl.getBoundingClientRect();
      const rowHdrW = this.getRowHeaderWidth();
      const colHdrH = this.getColHeaderHeight();
      const contentX = evt.clientX - rect.left + this.viewportEl.scrollLeft - rowHdrW;
      const contentY = evt.clientY - rect.top + this.viewportEl.scrollTop - colHdrH;
      const scaledColW = Math.round(DEFAULT_COL_WIDTH * this.zoom);
      const scaledRowH = Math.round(this.callbacks.getRowBaseHeight() * this.zoom);

      let nextRows = sheet.rowCount;
      let nextCols = sheet.colCount;
      let clamped = false;

      if (this.dragMode === "grid-resize-cols" || this.dragMode === "grid-resize-both") {
        let rawCols: number;
        if (contentX >= this.totalWidth) {
          rawCols =
            sheet.colCount +
            Math.round((contentX - this.totalWidth) / scaledColW);
        } else {
          rawCols = this.nearestColBoundary(contentX);
        }
        if (rawCols < this.dragGridMinCols) clamped = true;
        nextCols = clamp(rawCols, this.dragGridMinCols, MAX_COLS);
      }

      if (this.dragMode === "grid-resize-rows" || this.dragMode === "grid-resize-both") {
        let rawRows: number;
        if (contentY >= this.totalHeight) {
          rawRows =
            sheet.rowCount +
            Math.round((contentY - this.totalHeight) / scaledRowH);
        } else {
          rawRows = this.nearestRowBoundary(contentY);
        }
        if (rawRows < this.dragGridMinRows) clamped = true;
        nextRows = clamp(rawRows, this.dragGridMinRows, MAX_ROWS);
      }

      this.dragGridTargetRows = nextRows;
      this.dragGridTargetCols = nextCols;
      this.updateGridResizePreview(clamped);
      return;
    }

    const coord = this.coordFromClientPoint(evt.clientX, evt.clientY);
    if (!coord) return;

    if (this.dragMode === "formula-pick" && this.formulaPickStart && this.formulaPickInsertRange) {
      const start = this.formulaPickStart;
      const isSingle = coord.row === start.row && coord.col === start.col;
      const refStr = isSingle
        ? coordToAddress(start.row, start.col)
        : `${coordToAddress(Math.min(start.row, coord.row), Math.min(start.col, coord.col))}:${coordToAddress(Math.max(start.row, coord.row), Math.max(start.col, coord.col))}`;
      const { start: insStart, end: insEnd } = this.formulaPickInsertRange;
      const val = this.editorEl.value;
      this.editorEl.value = val.slice(0, insStart) + refStr + val.slice(insEnd);
      const nextEnd = insStart + refStr.length;
      this.formulaPickInsertRange = { start: insStart, end: nextEnd };
      this.editorEl.setSelectionRange(nextEnd, nextEnd);
      this.renderFormulaRefHighlights();
      this.notifyEditState();
      return;
    }

    if (this.dragMode === "select-cols") {
      this.store.selectColumn(coord.col, true);
      return;
    }

    if (this.dragMode === "select-rows") {
      this.store.selectRow(coord.row, true);
      return;
    }

    if (this.dragMode === "move-cols") {
      const rect = this.viewportEl.getBoundingClientRect();
      const rowHdrW = this.getRowHeaderWidth();
      const contentX =
        evt.clientX - rect.left + this.viewportEl.scrollLeft - rowHdrW;
      const ghostX = clamp(
        rowHdrW + contentX - this.dragMovePointerOffset,
        rowHdrW,
        rowHdrW + Math.max(0, this.totalWidth - this.dragMoveSpan),
      );
      this.dragGhostEl.setCssProps({ "--os-x": `${ghostX}px` });
      const nextDrop = this.nearestColBoundary(contentX);
      if (nextDrop !== this.dragDropIndex) {
        this.dragDropIndex = nextDrop;
        this.updateColDropIndicator();
        this.applyReorderVisuals();
      }
      return;
    }

    if (this.dragMode === "move-rows") {
      const rect = this.viewportEl.getBoundingClientRect();
      const colHdrH = this.getColHeaderHeight();
      const contentY =
        evt.clientY - rect.top + this.viewportEl.scrollTop - colHdrH;
      const ghostY = clamp(
        colHdrH + contentY - this.dragMovePointerOffset,
        colHdrH,
        colHdrH + Math.max(0, this.totalHeight - this.dragMoveSpan),
      );
      this.dragGhostEl.setCssProps({ "--os-y": `${ghostY}px` });
      const nextDrop = this.nearestRowBoundary(contentY);
      if (nextDrop !== this.dragDropIndex) {
        this.dragDropIndex = nextDrop;
        this.updateRowDropIndicator();
        this.applyReorderVisuals();
      }
      return;
    }

    if (this.dragMode === "move-cells" && this.dragCellMoveSource) {
      const sheet = this.store.getActiveSheet();
      const rows = this.dragCellMoveSource.end.row - this.dragCellMoveSource.start.row + 1;
      const cols = this.dragCellMoveSource.end.col - this.dragCellMoveSource.start.col + 1;
      this.dragCellMoveDest = {
        row: clamp(coord.row - this.dragCellMoveOffset.row, 0, Math.max(0, sheet.rowCount - rows)),
        col: clamp(coord.col - this.dragCellMoveOffset.col, 0, Math.max(0, sheet.colCount - cols)),
      };
      this.updateMoveCellsPreview();
      return;
    }

    if (this.dragMode === "select") {
      this.store.extendSelectionTo(coord);
    } else if (this.dragMode === "fill" && this.dragFillSource) {
      const src = this.dragFillSource;
      // Snap fill either vertically or horizontally based on dominant displacement
      const dRow =
        coord.row > src.end.row
          ? coord.row - src.end.row
          : coord.row < src.start.row
            ? src.start.row - coord.row
            : 0;
      const dCol =
        coord.col > src.end.col
          ? coord.col - src.end.col
          : coord.col < src.start.col
            ? src.start.col - coord.col
            : 0;

      if (dRow >= dCol) {
        this.dragFillTarget = {
          start: { row: Math.min(src.start.row, coord.row), col: src.start.col },
          end: { row: Math.max(src.end.row, coord.row), col: src.end.col },
        };
      } else {
        this.dragFillTarget = {
          start: { row: src.start.row, col: Math.min(src.start.col, coord.col) },
          end: { row: src.end.row, col: Math.max(src.end.col, coord.col) },
        };
      }
      this.updateFillPreview();
    }
  }

  private handlePointerUp(): void {
    this.clearLongPress();
    const mode = this.dragMode;
    const resizeCol = this.dragResizeCol;
    const resizeInitW = this.dragResizeInitialWidth;
    const resizePreviewW = this.dragResizePreviewWidth;
    const resizeRow = this.dragResizeRow;
    const resizeInitH = this.dragResizeInitialHeight;
    const resizePreviewH = this.dragResizePreviewHeight;
    const gridTargetRows = this.dragGridTargetRows;
    const gridTargetCols = this.dragGridTargetCols;
    const moveRange = this.dragMoveRange;
    const dropIndex = this.dragDropIndex;
    const cellMoveSource = this.dragCellMoveSource;
    const cellMoveDest = this.dragCellMoveDest;
    const fillSource = this.dragFillSource;
    const fillTarget = this.dragFillTarget;

    // Reset all drag state BEFORE committing store mutations so synchronous
    // store->renderVisible() callbacks never re-apply drag visuals onto fresh cells.
    this.dragMode = "none";
    this.dragResizeCol = -1;
    this.dragResizeRow = -1;
    this.dragFillSource = null;
    this.dragFillTarget = null;
    this.dragMoveRange = null;
    this.dragDropIndex = -1;
    this.dragCellMoveSource = null;
    this.dragCellMoveDest = null;
    this.formulaPickStart = null;
    this.formulaPickInsertRange = null;

    if (mode === "resize-col" && resizeCol >= 0) {
      this.resizeGuideEl.addClass("os-hidden");
      if (resizePreviewW !== resizeInitW) {
        this.store.setColumnWidth(resizeCol, resizePreviewW);
      }
      return;
    }
    if (mode === "resize-row" && resizeRow >= 0) {
      this.rowResizeGuideEl.addClass("os-hidden");
      if (resizePreviewH !== resizeInitH) {
        this.store.setRowHeight(resizeRow, resizePreviewH);
      }
      return;
    }
    if (
      mode === "grid-resize-cols" ||
      mode === "grid-resize-rows" ||
      mode === "grid-resize-both"
    ) {
      this.gridResizePreviewEl.addClass("os-hidden");
      this.gridResizeBadgeEl.addClass("os-hidden");
      this.store.resizeGrid(gridTargetRows, gridTargetCols);
      return;
    }
    if (mode === "move-cols" && moveRange) {
      this.dropColLineEl.addClass("os-hidden");
      this.clearReorderVisuals();
      this.store.moveCols(moveRange.start, moveRange.count, dropIndex);
    } else if (mode === "move-rows" && moveRange) {
      this.dropRowLineEl.addClass("os-hidden");
      this.clearReorderVisuals();
      this.store.moveRows(moveRange.start, moveRange.count, dropIndex);
    } else if (mode === "move-cells" && cellMoveSource && cellMoveDest) {
      this.movePreviewEl.addClass("os-hidden");
      this.store.moveRange(cellMoveSource, cellMoveDest);
    } else if (mode === "fill" && fillSource && fillTarget) {
      this.fillPreviewEl.addClass("os-hidden");
      this.store.fillRange(fillSource, fillTarget);
    }
  }

  private nearestColBoundary(contentX: number): number {
    const sheet = this.store.getActiveSheet();
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let c = 0; c <= sheet.colCount; c++) {
      const d = Math.abs((this.colOffsets[c] ?? 0) - contentX);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return best;
  }

  private nearestRowBoundary(contentY: number): number {
    const sheet = this.store.getActiveSheet();
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let r = 0; r <= sheet.rowCount; r++) {
      const d = Math.abs((this.rowOffsets[r] ?? 0) - contentY);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  }

  private updateColDropIndicator(): void {
    if (this.dragDropIndex < 0) {
      this.dropColLineEl.addClass("os-hidden");
      return;
    }
    const x = this.getRowHeaderWidth() + (this.colOffsets[this.dragDropIndex] ?? 0);
    this.dropColLineEl.removeClass("os-hidden");
    this.dropColLineEl.setCssProps({ "--os-x": `${x}px` });
  }

  private updateRowDropIndicator(): void {
    if (this.dragDropIndex < 0) {
      this.dropRowLineEl.addClass("os-hidden");
      return;
    }
    const y = this.getColHeaderHeight() + (this.rowOffsets[this.dragDropIndex] ?? 0);
    this.dropRowLineEl.removeClass("os-hidden");
    this.dropRowLineEl.setCssProps({ "--os-y": `${y}px` });
  }

  private applyReorderVisuals(): void {
    if (!this.dragMoveRange) return;
    const { start, count } = this.dragMoveRange;
    const end = start + count;
    const target = this.dragDropIndex;
    const span = this.dragMoveSpan;

    if (this.dragMode === "move-cols") {
      const shiftForCol = (col: number): number => {
        if (col >= start && col < end) return 0;
        if (target > end && col >= end && col < target) return -span;
        if (target < start && col >= target && col < start) return span;
        return 0;
      };
      for (const [col, el] of this.renderedColHeaders) {
        el.toggleClass("os-drag-source", col >= start && col < end);
        el.setCssProps({ "--os-shift-x": `${shiftForCol(col)}px` });
      }
      for (const [key, el] of this.renderedCells) {
        const col = Number.parseInt(key.slice(key.indexOf(",") + 1), 10);
        el.toggleClass("os-drag-source", col >= start && col < end);
        el.setCssProps({ "--os-shift-x": `${shiftForCol(col)}px` });
      }
    } else if (this.dragMode === "move-rows") {
      const shiftForRow = (row: number): number => {
        if (row >= start && row < end) return 0;
        if (target > end && row >= end && row < target) return -span;
        if (target < start && row >= target && row < start) return span;
        return 0;
      };
      for (const [row, el] of this.renderedRowHeaders) {
        el.toggleClass("os-drag-source", row >= start && row < end);
        el.setCssProps({ "--os-shift-y": `${shiftForRow(row)}px` });
      }
      for (const [key, el] of this.renderedCells) {
        const row = Number.parseInt(key.slice(0, key.indexOf(",")), 10);
        el.toggleClass("os-drag-source", row >= start && row < end);
        el.setCssProps({ "--os-shift-y": `${shiftForRow(row)}px` });
      }
    }
  }

  private clearReorderVisuals(): void {
    this.dragGhostEl.addClass("os-hidden");
    this.viewportEl.removeClass("os-is-dragging", "os-is-reordering");
    for (const el of this.renderedColHeaders.values()) {
      el.removeClass("os-drag-source");
      el.setCssProps({ "--os-shift-x": "" });
    }
    for (const el of this.renderedRowHeaders.values()) {
      el.removeClass("os-drag-source");
      el.setCssProps({ "--os-shift-y": "" });
    }
    for (const el of this.renderedCells.values()) {
      el.removeClass("os-drag-source");
      el.setCssProps({ "--os-shift-x": "", "--os-shift-y": "" });
    }
  }

  private updateMoveCellsPreview(): void {
    if (!this.dragCellMoveSource || !this.dragCellMoveDest) {
      this.movePreviewEl.addClass("os-hidden");
      return;
    }
    const rows = this.dragCellMoveSource.end.row - this.dragCellMoveSource.start.row + 1;
    const cols = this.dragCellMoveSource.end.col - this.dragCellMoveSource.start.col + 1;
    const endRow = this.dragCellMoveDest.row + rows - 1;
    const endCol = this.dragCellMoveDest.col + cols - 1;
    const x = this.getRowHeaderWidth() + this.getColLeft(this.dragCellMoveDest.col);
    const y = this.getColHeaderHeight() + this.getRowTop(this.dragCellMoveDest.row);
    const w =
      this.getColLeft(endCol) +
      this.getColWidth(endCol) -
      this.getColLeft(this.dragCellMoveDest.col);
    const h =
      this.getRowTop(endRow) +
      this.getRowHeight(endRow) -
      this.getRowTop(this.dragCellMoveDest.row);

    this.movePreviewEl.removeClass("os-hidden");
    this.movePreviewEl.setCssProps({
      "--os-x": `${x}px`,
      "--os-y": `${y}px`,
      "--os-w": `${w}px`,
      "--os-h": `${h}px`,
    });
  }

  private applyLiveColumnResizePreview(): void {
    const col = this.dragResizeCol;
    if (col < 0) return;
    const prevWidth = this.getColWidth(col);
    const scaledNext = Math.round(this.dragResizePreviewWidth * this.zoom);
    const diff = scaledNext - prevWidth;
    if (diff === 0) return;

    for (let c = col + 1; c < this.colOffsets.length; c++) {
      this.colOffsets[c] = (this.colOffsets[c] ?? 0) + diff;
    }
    this.totalWidth += diff;
    this.sizerEl.setCssProps({
      "--os-total-w": `${this.totalWidth + this.getRowHeaderWidth() + Math.round(ADD_BTN_COL_WIDTH * this.zoom)}px`,
    });
    this.updateGridEdgeHandles();
    this.updateResizeGuide();
    this.scheduleRender();
  }

  private updateResizeGuide(): void {
    if (this.dragResizeCol < 0) {
      this.resizeGuideEl.addClass("os-hidden");
      return;
    }
    const x =
      this.getRowHeaderWidth() +
      this.getColLeft(this.dragResizeCol) +
      this.getColWidth(this.dragResizeCol);
    this.resizeGuideEl.removeClass("os-hidden");
    this.resizeGuideEl.setCssProps({ "--os-x": `${x}px` });
  }

  private applyLiveRowResizePreview(): void {
    const row = this.dragResizeRow;
    if (row < 0) return;
    const prevHeight = this.getRowHeight(row);
    const scaledNext = Math.round(this.dragResizePreviewHeight * this.zoom);
    const diff = scaledNext - prevHeight;
    if (diff === 0) return;

    for (let r = row + 1; r < this.rowOffsets.length; r++) {
      this.rowOffsets[r] = (this.rowOffsets[r] ?? 0) + diff;
    }
    this.totalHeight += diff;
    this.sizerEl.setCssProps({
      "--os-total-h": `${this.totalHeight + this.getColHeaderHeight() + Math.round(ADD_BTN_ROW_HEIGHT * this.zoom)}px`,
    });
    this.updateGridEdgeHandles();
    this.updateRowResizeGuide();
    this.scheduleRender();
  }

  private updateRowResizeGuide(): void {
    if (this.dragResizeRow < 0) {
      this.rowResizeGuideEl.addClass("os-hidden");
      return;
    }
    const y =
      this.getColHeaderHeight() +
      this.getRowTop(this.dragResizeRow) +
      this.getRowHeight(this.dragResizeRow);
    this.rowResizeGuideEl.removeClass("os-hidden");
    this.rowResizeGuideEl.setCssProps({ "--os-y": `${y}px` });
  }

  private updateGridResizePreview(clamped: boolean): void {
    const sheet = this.store.getActiveSheet();
    const rowHdrW = this.getRowHeaderWidth();
    const colHdrH = this.getColHeaderHeight();
    const scaledColW = Math.round(DEFAULT_COL_WIDTH * this.zoom);
    const scaledRowH = Math.round(this.callbacks.getRowBaseHeight() * this.zoom);

    const targetRows = this.dragGridTargetRows;
    const targetCols = this.dragGridTargetCols;
    const previewW =
      targetCols <= sheet.colCount
        ? (this.colOffsets[targetCols] ?? 0)
        : this.totalWidth + (targetCols - sheet.colCount) * scaledColW;
    const previewH =
      targetRows <= sheet.rowCount
        ? (this.rowOffsets[targetRows] ?? 0)
        : this.totalHeight + (targetRows - sheet.rowCount) * scaledRowH;

    const dR = targetRows - sheet.rowCount;
    const dC = targetCols - sheet.colCount;
    const shrinking = dR < 0 || dC < 0;

    this.gridResizePreviewEl.removeClass("os-hidden");
    this.gridResizePreviewEl.toggleClass("os-is-shrinking", shrinking);
    this.gridResizePreviewEl.toggleClass("os-is-clamped", clamped);
    this.gridResizePreviewEl.setCssProps({
      "--os-x": `${rowHdrW}px`,
      "--os-y": `${colHdrH}px`,
      "--os-w": `${previewW}px`,
      "--os-h": `${previewH}px`,
    });

    const parts: string[] = [];
    if (dR !== 0) parts.push(`${dR > 0 ? "+" : ""}${dR}R`);
    if (dC !== 0) parts.push(`${dC > 0 ? "+" : ""}${dC}C`);
    const suffix = parts.length > 0 ? ` (${parts.join(", ")})` : "";
    this.gridResizeBadgeEl.setText(`${targetRows} × ${targetCols}${suffix}`);
    this.gridResizeBadgeEl.removeClass("os-hidden");
    this.gridResizeBadgeEl.toggleClass("os-is-shrinking", shrinking);
    this.gridResizeBadgeEl.setCssProps({
      "--os-x": `${rowHdrW + previewW + 8}px`,
      "--os-y": `${Math.max(colHdrH, colHdrH + previewH - 22)}px`,
    });
  }

  private updateGridEdgeHandles(): void {
    const rowHdrW = this.getRowHeaderWidth();
    const colHdrH = this.getColHeaderHeight();
    this.gridEdgeColEl.setCssProps({
      "--os-x": `${rowHdrW + this.totalWidth - 3}px`,
      "--os-y": `${colHdrH}px`,
      "--os-h": `${this.totalHeight}px`,
    });
    this.gridEdgeRowEl.setCssProps({
      "--os-x": `${rowHdrW}px`,
      "--os-y": `${colHdrH + this.totalHeight - 3}px`,
      "--os-w": `${this.totalWidth}px`,
    });
    this.gridEdgeCornerEl.setCssProps({
      "--os-x": `${rowHdrW + this.totalWidth}px`,
      "--os-y": `${colHdrH + this.totalHeight}px`,
    });
  }

  private handleGridKeyDown(evt: KeyboardEvent): void {
    const mod = evt.ctrlKey || evt.metaKey;
    const readOnly = this.isReadOnly();

    if (mod && evt.key.toLowerCase() === "z") {
      if (readOnly) return;
      evt.preventDefault();
      if (evt.shiftKey) this.store.redo();
      else this.store.undo();
      return;
    }
    if (mod && evt.key.toLowerCase() === "y") {
      if (readOnly) return;
      evt.preventDefault();
      this.store.redo();
      return;
    }
    if (mod && evt.key.toLowerCase() === "c") {
      evt.preventDefault();
      void this.copySelectionToClipboard(false);
      return;
    }
    if (mod && evt.key.toLowerCase() === "x") {
      if (readOnly) return;
      evt.preventDefault();
      void this.copySelectionToClipboard(true);
      return;
    }
    if (mod && evt.key.toLowerCase() === "v") {
      if (readOnly) return;
      evt.preventDefault();
      void this.pasteFromClipboard();
      return;
    }
    if (mod && evt.key.toLowerCase() === "a") {
      evt.preventDefault();
      this.store.selectAll();
      return;
    }
    if (mod && evt.key.toLowerCase() === "f") {
      evt.preventDefault();
      this.callbacks.onRequestFind?.();
      return;
    }
    if (mod && evt.key.toLowerCase() === "b") {
      if (readOnly) return;
      evt.preventDefault();
      this.toggleStyleFlag("bold");
      return;
    }
    if (mod && evt.key.toLowerCase() === "i") {
      if (readOnly) return;
      evt.preventDefault();
      this.toggleStyleFlag("italic");
      return;
    }

    const sheet = this.store.getActiveSheet();

    switch (evt.key) {
      case "ArrowUp":
        evt.preventDefault();
        if (mod) this.jumpEdge(-1, 0, evt.shiftKey);
        else this.moveActiveCell(-1, 0, evt.shiftKey);
        return;
      case "ArrowDown":
        evt.preventDefault();
        if (mod) this.jumpEdge(1, 0, evt.shiftKey);
        else this.moveActiveCell(1, 0, evt.shiftKey);
        return;
      case "ArrowLeft":
        evt.preventDefault();
        if (mod) this.jumpEdge(0, -1, evt.shiftKey);
        else this.moveActiveCell(0, -1, evt.shiftKey);
        return;
      case "ArrowRight":
        evt.preventDefault();
        if (mod) this.jumpEdge(0, 1, evt.shiftKey);
        else this.moveActiveCell(0, 1, evt.shiftKey);
        return;
      case "Tab":
        evt.preventDefault();
        this.moveActiveCell(0, evt.shiftKey ? -1 : 1, false);
        return;
      case "Enter":
        if (readOnly) return;
        evt.preventDefault();
        this.startEdit();
        return;
      case "F2":
        if (readOnly) return;
        evt.preventDefault();
        this.startEdit();
        return;
      case "Home":
        evt.preventDefault();
        if (mod) {
          this.store.setSelection({ row: 0, col: 0 });
          this.scrollCellIntoView({ row: 0, col: 0 });
        } else {
          const cur = this.store.getActiveCell();
          this.store.setSelection({ row: cur.row, col: 0 });
          this.scrollCellIntoView({ row: cur.row, col: 0 });
        }
        return;
      case "End": {
        evt.preventDefault();
        const used = getSheetUsedBounds(sheet);
        if (mod) {
          const target = {
            row: Math.max(0, used.maxRow),
            col: Math.max(0, used.maxCol),
          };
          this.store.setSelection(target);
          this.scrollCellIntoView(target);
        } else {
          const cur = this.store.getActiveCell();
          const target = { row: cur.row, col: Math.max(0, used.maxCol) };
          this.store.setSelection(target);
          this.scrollCellIntoView(target);
        }
        return;
      }
      case "PageDown":
        evt.preventDefault();
        this.moveActiveCell(15, 0, evt.shiftKey);
        return;
      case "PageUp":
        evt.preventDefault();
        this.moveActiveCell(-15, 0, evt.shiftKey);
        return;
      case "Delete":
      case "Backspace":
        if (readOnly) return;
        evt.preventDefault();
        this.store.clearRange();
        return;
      default:
        // Printable character starts type-to-edit immediately
        if (!readOnly && !mod && !evt.altKey && evt.key.length === 1) {
          evt.preventDefault();
          this.startEdit(this.store.getActiveCell(), evt.key);
        }
    }
  }

  private toggleStyleFlag(flag: "bold" | "italic"): void {
    const active = this.store.getActiveCell();
    const cur = this.store.getCellData(active.row, active.col)?.s?.[flag] ?? false;
    this.store.updateRangeStyle((s) => ({ ...(s ?? {}), [flag]: !cur }));
  }

  private moveActiveCell(dr: number, dc: number, extend: boolean): void {
    const sheet = this.store.getActiveSheet();
    if (extend) {
      const raw = this.store.getRawSelection();
      const target = {
        row: clamp(raw.end.row + dr, 0, sheet.rowCount - 1),
        col: clamp(raw.end.col + dc, 0, sheet.colCount - 1),
      };
      this.store.extendSelectionTo(target);
      this.scrollCellIntoView(target);
    } else {
      const cur = this.store.getActiveCell();
      const curMerge = this.store.getMergeAt(cur.row, cur.col);
      const baseRow = curMerge
        ? dr > 0
          ? curMerge.end.row
          : curMerge.start.row
        : cur.row;
      const baseCol = curMerge
        ? dc > 0
          ? curMerge.end.col
          : curMerge.start.col
        : cur.col;
      const target = {
        row: clamp(baseRow + dr, 0, sheet.rowCount - 1),
        col: clamp(baseCol + dc, 0, sheet.colCount - 1),
      };
      this.store.setSelection(target);
      this.scrollCellIntoView(target);
    }
  }

  private jumpEdge(dr: number, dc: number, extend: boolean): void {
    const sheet = this.store.getActiveSheet();
    const start = extend
      ? this.store.getRawSelection().end
      : this.store.getActiveCell();

    const isFilled = (r: number, c: number): boolean => {
      const cell = this.store.getCellData(r, c, sheet);
      return cell !== undefined && (cell.v !== undefined || cell.f !== undefined);
    };

    let r = start.row;
    let c = start.col;
    const startFilled = isFilled(r, c);
    const nextR = r + dr;
    const nextC = c + dc;

    if (
      nextR < 0 ||
      nextR >= sheet.rowCount ||
      nextC < 0 ||
      nextC >= sheet.colCount
    ) {
      return;
    }

    if (startFilled && isFilled(nextR, nextC)) {
      while (
        r + dr >= 0 &&
        r + dr < sheet.rowCount &&
        c + dc >= 0 &&
        c + dc < sheet.colCount &&
        isFilled(r + dr, c + dc)
      ) {
        r += dr;
        c += dc;
      }
    } else {
      r += dr;
      c += dc;
      while (
        r >= 0 &&
        r < sheet.rowCount &&
        c >= 0 &&
        c < sheet.colCount &&
        !isFilled(r, c)
      ) {
        if (
          r + dr < 0 ||
          r + dr >= sheet.rowCount ||
          c + dc < 0 ||
          c + dc >= sheet.colCount
        ) {
          break;
        }
        r += dr;
        c += dc;
      }
    }

    const target = { row: r, col: c };
    if (extend) this.store.extendSelectionTo(target);
    else this.store.setSelection(target);
    this.scrollCellIntoView(target);
  }

  private rebuildMetrics(): void {
    const sheet = this.store.getActiveSheet();
    const baseRowH = this.callbacks.getRowBaseHeight();
    const z = this.zoom;

    this.colOffsets = new Float64Array(sheet.colCount + 1);
    let x = 0;
    for (let c = 0; c < sheet.colCount; c++) {
      this.colOffsets[c] = x;
      x += Math.round((getColumnMeta(sheet, c)?.width ?? DEFAULT_COL_WIDTH) * z);
    }
    this.colOffsets[sheet.colCount] = x;
    this.totalWidth = x;

    this.rowOffsets = new Float64Array(sheet.rowCount + 1);
    let y = 0;
    for (let r = 0; r < sheet.rowCount; r++) {
      this.rowOffsets[r] = y;
      y += Math.round((getRowMeta(sheet, r)?.height ?? baseRowH) * z);
    }
    this.rowOffsets[sheet.rowCount] = y;
    this.totalHeight = y;

    const scaledRowHdrW = Math.round(ROW_HEADER_WIDTH * z);
    const scaledColHdrH = Math.round(COL_HEADER_HEIGHT * z);
    this.viewportEl.setCssProps({
      "--os-zoom": String(z),
      "--os-row-hdr-w": `${scaledRowHdrW}px`,
      "--os-col-hdr-h": `${scaledColHdrH}px`,
    });

    this.sizerEl.setCssProps({
      "--os-total-w": `${this.totalWidth + this.getRowHeaderWidth() + Math.round(ADD_BTN_COL_WIDTH * z)}px`,
      "--os-total-h": `${this.totalHeight + this.getColHeaderHeight() + Math.round(ADD_BTN_ROW_HEIGHT * z)}px`,
    });
    this.updateGridEdgeHandles();
  }

  private getColLeft(col: number): number {
    return this.colOffsets[col] ?? 0;
  }

  private getColWidth(col: number): number {
    return (this.colOffsets[col + 1] ?? 0) - (this.colOffsets[col] ?? 0);
  }

  private getRowTop(row: number): number {
    return this.rowOffsets[row] ?? 0;
  }

  private getRowHeight(row: number): number {
    return (this.rowOffsets[row + 1] ?? 0) - (this.rowOffsets[row] ?? 0);
  }

  private scheduleRender(): void {
    if (this.rafPending) return;
    this.rafPending = true;
    this.viewportEl.win.requestAnimationFrame(() => {
      this.rafPending = false;
      this.renderVisible(false);
    });
  }

  private clearRenderedCaches(): void {
    for (const el of this.renderedCells.values()) el.remove();
    for (const el of this.renderedColHeaders.values()) el.remove();
    for (const el of this.renderedRowHeaders.values()) el.remove();
    this.renderedCells.clear();
    this.renderedColHeaders.clear();
    this.renderedRowHeaders.clear();
  }

  private renderVisible(forceContent: boolean): void {
    const sheet = this.store.getActiveSheet();
    const scrollTop = this.viewportEl.scrollTop;
    const scrollLeft = this.viewportEl.scrollLeft;
    const rowHdrW = this.getRowHeaderWidth();
    const colHdrH = this.getColHeaderHeight();
    const viewW = Math.max(320, this.viewportEl.clientWidth - rowHdrW);
    const viewH = Math.max(200, this.viewportEl.clientHeight - colHdrH);

    const frozenRows = Math.min(sheet.frozenRows ?? 0, sheet.rowCount);
    const frozenCols = Math.min(sheet.frozenCols ?? 0, sheet.colCount);

    const startRow = Math.max(
      frozenRows,
      lowerBound(this.rowOffsets, scrollTop) - OVERSCAN_ROWS,
    );
    const endRow = Math.min(
      sheet.rowCount - 1,
      lowerBound(this.rowOffsets, scrollTop + viewH) + OVERSCAN_ROWS,
    );

    const startCol = Math.max(
      frozenCols,
      lowerBound(this.colOffsets, scrollLeft) - OVERSCAN_COLS,
    );
    const endCol = Math.min(
      sheet.colCount - 1,
      lowerBound(this.colOffsets, scrollLeft + viewW) + OVERSCAN_COLS,
    );

    const visibleRows: number[] = [];
    for (let r = 0; r < frozenRows; r++) visibleRows.push(r);
    for (let r = startRow; r <= endRow; r++) visibleRows.push(r);

    const visibleCols: number[] = [];
    for (let c = 0; c < frozenCols; c++) visibleCols.push(c);
    for (let c = startCol; c <= endCol; c++) visibleCols.push(c);

    this.cornerLayerEl.toggleClass("os-hidden", rowHdrW === 0 || colHdrH === 0);
    this.colHeadersEl.toggleClass("os-hidden", colHdrH === 0);
    this.frozenColHeadersEl.toggleClass("os-hidden", colHdrH === 0 || frozenCols === 0);
    this.rowHeadersEl.toggleClass("os-hidden", rowHdrW === 0);
    this.frozenRowHeadersEl.toggleClass("os-hidden", rowHdrW === 0 || frozenRows === 0);

    if (colHdrH > 0) {
      this.renderColHeaders(visibleCols, frozenCols, rowHdrW);
    }
    if (rowHdrW > 0) {
      this.renderRowHeaders(visibleRows, frozenRows, colHdrH);
    }
    this.renderCells(
      sheet,
      visibleRows,
      visibleCols,
      frozenRows,
      frozenCols,
      rowHdrW,
      colHdrH,
      forceContent,
    );

    this.updateHeaderHighlights();
    this.updateSelectionOverlay();
    if (this.dragMode === "move-cols" || this.dragMode === "move-rows") {
      this.applyReorderVisuals();
    }
    if (this.isEditing) {
      this.positionEditor(this.editCoord);
      this.renderFormulaRefHighlights();
    }
  }

  private renderFormulaRefHighlights(): void {
    this.refHighlightsEl.empty();
    if (!this.isEditing) return;
    const raw = this.editorEl.value;
    if (!raw.trim().startsWith("=")) return;

    const sheet = this.store.getActiveSheet();
    const sheetLower = sheet.name.trim().toLowerCase();
    const refs = extractFormulaReferences(raw, getSheetUsedBounds(sheet));
    const rowHdrW = this.getRowHeaderWidth();
    const colHdrH = this.getColHeaderHeight();

    for (const ref of refs) {
      if (ref.sheet && ref.sheet.trim().toLowerCase() !== sheetLower) {
        continue;
      }
      const sr = clamp(ref.range.start.row, 0, sheet.rowCount - 1);
      const er = clamp(ref.range.end.row, 0, sheet.rowCount - 1);
      const sc = clamp(ref.range.start.col, 0, sheet.colCount - 1);
      const ec = clamp(ref.range.end.col, 0, sheet.colCount - 1);

      const x = rowHdrW + this.getColLeft(sc);
      const y = colHdrH + this.getRowTop(sr);
      const w = this.getColLeft(ec) + this.getColWidth(ec) - this.getColLeft(sc);
      const h = this.getRowTop(er) + this.getRowHeight(er) - this.getRowTop(sr);

      const box = this.refHighlightsEl.createDiv({
        cls: `os-ref-box os-ref-color-${ref.colorIndex}`,
      });
      box.setCssProps({
        "--os-x": `${x}px`,
        "--os-y": `${y}px`,
        "--os-w": `${w}px`,
        "--os-h": `${h}px`,
      });
    }
  }

  private renderColHeaders(
    visibleCols: number[],
    frozenCols: number,
    rowHdrW: number,
  ): void {
    const keep = new Set(visibleCols);
    for (const [col, el] of this.renderedColHeaders) {
      if (!keep.has(col)) {
        el.remove();
        this.renderedColHeaders.delete(col);
      }
    }

    for (const col of visibleCols) {
      const isFrozen = col < frozenCols;
      const parent = isFrozen ? this.frozenColHeadersEl : this.colHeadersEl;
      let el = this.renderedColHeaders.get(col);
      if (!el) {
        el = parent.createDiv({
          cls: "os-col-header",
          attr: {
            role: "columnheader",
            "data-col": String(col),
          },
        });
        el.createSpan({ cls: "os-header-label", text: colIndexToLabel(col) });
        el.createDiv({
          cls: "os-col-resize",
          attr: { "data-col": String(col), "aria-hidden": "true" },
        });
        this.renderedColHeaders.set(col, el);
      } else if (el.parentElement !== parent) {
        parent.appendChild(el);
      }
      const x = rowHdrW + this.getColLeft(col);
      el.toggleClass("os-is-frozen-col", isFrozen);
      el.setCssProps({
        "--os-x": `${x}px`,
        "--os-w": `${this.getColWidth(col)}px`,
      });
    }

    this.addColBtnEl.setCssProps({
      "--os-x": `${rowHdrW + this.totalWidth}px`,
    });
  }

  private renderRowHeaders(
    visibleRows: number[],
    frozenRows: number,
    colHdrH: number,
  ): void {
    const keep = new Set(visibleRows);
    for (const [row, el] of this.renderedRowHeaders) {
      if (!keep.has(row)) {
        el.remove();
        this.renderedRowHeaders.delete(row);
      }
    }

    for (const row of visibleRows) {
      const isFrozen = row < frozenRows;
      const parent = isFrozen ? this.frozenRowHeadersEl : this.rowHeadersEl;
      let el = this.renderedRowHeaders.get(row);
      if (!el) {
        el = parent.createDiv({
          cls: "os-row-header",
          attr: {
            role: "rowheader",
            "data-row": String(row),
          },
        });
        el.createSpan({ cls: "os-header-label", text: String(row + 1) });
        el.createDiv({
          cls: "os-row-resize",
          attr: { "data-row": String(row), "aria-hidden": "true" },
        });
        this.renderedRowHeaders.set(row, el);
      } else if (el.parentElement !== parent) {
        parent.appendChild(el);
      }
      const y = colHdrH + this.getRowTop(row);
      el.toggleClass("os-is-frozen-row", isFrozen);
      el.setCssProps({
        "--os-y": `${y}px`,
        "--os-h": `${this.getRowHeight(row)}px`,
      });
    }

    this.addRowBtnEl.setCssProps({
      "--os-y": `${colHdrH + this.totalHeight}px`,
    });
  }

  private renderCells(
    sheet: SheetData,
    visibleRows: number[],
    visibleCols: number[],
    frozenRows: number,
    frozenCols: number,
    rowHdrW: number,
    colHdrH: number,
    forceContent: boolean,
  ): void {
    const merges = parseSheetMerges(sheet);
    const anchorMap = new Map<string, CellRange>();
    const coveredSet = new Set<string>();
    const extraAnchors: Array<{ r: number; c: number }> = [];
    const visRowSet = new Set(visibleRows);
    const visColSet = new Set(visibleCols);
    const minVisR = visibleRows.length > 0 ? visibleRows[0]! : 0;
    const maxVisR = visibleRows.length > 0 ? visibleRows[visibleRows.length - 1]! : -1;
    const minVisC = visibleCols.length > 0 ? visibleCols[0]! : 0;
    const maxVisC = visibleCols.length > 0 ? visibleCols[visibleCols.length - 1]! : -1;

    for (const m of merges) {
      anchorMap.set(`${m.start.row},${m.start.col}`, m);
      const intersectsVis =
        (m.end.row >= minVisR && m.start.row <= maxVisR && m.end.col >= minVisC && m.start.col <= maxVisC) ||
        m.start.row < frozenRows ||
        m.start.col < frozenCols;
      if (!intersectsVis) continue;
      for (let mr = m.start.row; mr <= m.end.row; mr++) {
        for (let mc = m.start.col; mc <= m.end.col; mc++) {
          if (mr === m.start.row && mc === m.start.col) continue;
          coveredSet.add(`${mr},${mc}`);
        }
      }
      if (!visRowSet.has(m.start.row) || !visColSet.has(m.start.col)) {
        extraAnchors.push({ r: m.start.row, c: m.start.col });
      }
    }

    const toRender: Array<{ r: number; c: number }> = [...extraAnchors];
    const keep = new Set<string>();
    for (const item of extraAnchors) {
      keep.add(`${item.r},${item.c}`);
    }
    for (const r of visibleRows) {
      for (const c of visibleCols) {
        const key = `${r},${c}`;
        if (coveredSet.has(key)) continue;
        if (!keep.has(key)) {
          keep.add(key);
          toRender.push({ r, c });
        }
      }
    }

    for (const [key, el] of this.renderedCells) {
      if (!keep.has(key)) {
        el.remove();
        this.renderedCells.delete(key);
      }
    }

    const fmtOpts = this.callbacks.getFormatOptions();
    const sourcePath = this.callbacks.getSourcePath();

    for (const { r, c } of toRender) {
      const key = `${r},${c}`;
      const merge = anchorMap.get(key);
      const endR = merge ? merge.end.row : r;
      const endC = merge ? merge.end.col : c;

      const isFrozenRow = r < frozenRows;
      const isFrozenRowEdge = frozenRows > 0 && endR === frozenRows - 1;
      const isFrozenCol = c < frozenCols;
      const isFrozenColEdge = frozenCols > 0 && endC === frozenCols - 1;

      const y = colHdrH + this.getRowTop(r);
      const h = merge
        ? this.getRowTop(endR) + this.getRowHeight(endR) - this.getRowTop(r)
        : this.getRowHeight(r);
      const x = rowHdrW + this.getColLeft(c);
      const w = merge
        ? this.getColLeft(endC) + this.getColWidth(endC) - this.getColLeft(c)
        : this.getColWidth(c);
      const parent =
        isFrozenRow && isFrozenCol
          ? this.frozenCornerLayerEl
          : isFrozenRow
            ? this.frozenRowsLayerEl
            : isFrozenCol
              ? this.frozenColsLayerEl
              : this.cellsLayerEl;

      let el = this.renderedCells.get(key);
      const isNew = !el;
      if (!el) {
        el = parent.createDiv({
          cls: "os-cell",
          attr: {
            role: "gridcell",
            "data-row": String(r),
            "data-col": String(c),
          },
        });
        this.renderedCells.set(key, el);
      } else if (el.parentElement !== parent) {
        parent.appendChild(el);
      }

      el.toggleClass("os-is-frozen-row", isFrozenRow);
      el.toggleClass("os-is-frozen-col", isFrozenCol);
      el.toggleClass("os-frozen-row-edge", isFrozenRowEdge);
      el.toggleClass("os-frozen-col-edge", isFrozenColEdge);
      el.toggleClass("os-row-odd", r % 2 === 1);
      el.toggleClass("os-cell-merged", Boolean(merge));

      el.setCssProps({
        "--os-x": `${x}px`,
        "--os-y": `${y}px`,
        "--os-w": `${w}px`,
        "--os-h": `${h}px`,
      });

      if (isNew || forceContent) {
        this.paintCellContent(el, sheet, r, c, fmtOpts, sourcePath, merge);
      }
    }
  }

  private refreshRenderedCells(): void {
    const sheet = this.store.getActiveSheet();
    const fmtOpts = this.callbacks.getFormatOptions();
    const sourcePath = this.callbacks.getSourcePath();
    const merges = parseSheetMerges(sheet);
    const anchorMap = new Map<string, CellRange>();
    for (const m of merges) anchorMap.set(`${m.start.row},${m.start.col}`, m);

    for (const [key, el] of this.renderedCells) {
      const comma = key.indexOf(",");
      const r = Number.parseInt(key.slice(0, comma), 10);
      const c = Number.parseInt(key.slice(comma + 1), 10);
      this.paintCellContent(el, sheet, r, c, fmtOpts, sourcePath, anchorMap.get(key));
    }
  }

  private paintCellContent(
    el: HTMLElement,
    sheet: SheetData,
    r: number,
    c: number,
    fmtOpts: FormatOptions,
    sourcePath: string,
    merge?: CellRange,
  ): void {
    const cell = this.store.getCellData(r, c, sheet);
    const colMeta = getColumnMeta(sheet, c);
    const val = this.store.getEvaluatedValue(r, c, sheet);
    const fmt = resolveEffectiveFormat(cell?.s, colMeta);
    const align = resolveEffectiveAlign(val, cell?.s, colMeta);
    const display = formatCellValue(val, fmt, fmtOpts);

    // Clear semantic color & style modifier classes cleanly
    el.className = "os-cell";
    const frozenRows = sheet.frozenRows ?? 0;
    const frozenCols = sheet.frozenCols ?? 0;
    const endR = merge ? merge.end.row : r;
    const endC = merge ? merge.end.col : c;
    if (r < frozenRows) el.addClass("os-is-frozen-row");
    if (c < frozenCols) el.addClass("os-is-frozen-col");
    if (frozenRows > 0 && endR === frozenRows - 1) el.addClass("os-frozen-row-edge");
    if (frozenCols > 0 && endC === frozenCols - 1) el.addClass("os-frozen-col-edge");
    if (r % 2 === 1) el.addClass("os-row-odd");
    if (merge) el.addClass("os-cell-merged");

    el.addClass(`os-align-${align}`);
    if (typeof val === "number") el.addClass("os-numeric");
    if (isCellError(val)) {
      el.addClass("os-cell-error");
      el.setAttribute("title", val.message ?? val.code);
    } else {
      el.removeAttribute("title");
    }

    const s = cell?.s;
    applyCellVisualStyles(el, s);

    // 3-state text overflow mode: overflow (default) | wrap | clip
    const overflowMode = s?.overflow ?? (s?.wrap ? "wrap" : "overflow");
    if (overflowMode === "wrap") {
      el.addClass("os-wrap");
    } else if (overflowMode === "clip") {
      el.addClass("os-clip");
    } else if (display && align === "left") {
      // Allow visual spill only when immediate right neighbor is empty
      const nextCol = endC + 1;
      const rightVal =
        nextCol < sheet.colCount
          ? this.store.getEvaluatedValue(r, nextCol, sheet)
          : "__edge__";
      const rightCell =
        nextCol < sheet.colCount ? this.store.getCellData(r, nextCol, sheet) : undefined;
      if (rightVal === null && !rightCell?.f && !rightCell?.v) {
        el.addClass("os-overflow-spill");
      }
    }

    el.empty();
    const inner = el.createSpan({ cls: "os-cell-inner" });
    renderCellDisplayContent(inner, display, this.app, sourcePath);
  }

  private updateHeaderHighlights(): void {
    const sheet = this.store.getActiveSheet();
    const sel = this.store.getSelection();
    const fullCols = sel.start.row === 0 && sel.end.row === sheet.rowCount - 1;
    const fullRows = sel.start.col === 0 && sel.end.col === sheet.colCount - 1;

    for (const [col, el] of this.renderedColHeaders) {
      const active = col >= sel.start.col && col <= sel.end.col;
      el.toggleClass("os-header-active", active);
      el.toggleClass("os-header-draggable", active && fullCols);
    }
    for (const [row, el] of this.renderedRowHeaders) {
      const active = row >= sel.start.row && row <= sel.end.row;
      el.toggleClass("os-header-active", active);
      el.toggleClass("os-header-draggable", active && fullRows);
    }
  }

  private getOverlayLayer(
    inFrozenRows: boolean,
    inFrozenCols: boolean,
  ): HTMLElement {
    if (inFrozenRows && inFrozenCols) return this.frozenCornerLayerEl;
    if (inFrozenRows) return this.frozenRowsLayerEl;
    if (inFrozenCols) return this.frozenColsLayerEl;
    return this.sizerEl;
  }

  private updateSelectionOverlay(): void {
    const sheet = this.store.getActiveSheet();
    const frozenRows = sheet.frozenRows ?? 0;
    const frozenCols = sheet.frozenCols ?? 0;
    const active = this.store.getActiveCell();
    const sel = this.store.getSelection();
    const rowHdrW = this.getRowHeaderWidth();
    const colHdrH = this.getColHeaderHeight();
    const activeMerge = this.store.getMergeAt(active.row, active.col);
    const ar0 = activeMerge ? activeMerge.start.row : active.row;
    const ar1 = activeMerge ? activeMerge.end.row : active.row;
    const ac0 = activeMerge ? activeMerge.start.col : active.col;
    const ac1 = activeMerge ? activeMerge.end.col : active.col;

    const activeLayer = this.getOverlayLayer(ar0 < frozenRows, ac0 < frozenCols);
    if (this.activeBoxEl.parentElement !== activeLayer) {
      activeLayer.appendChild(this.activeBoxEl);
    }

    const ax = rowHdrW + this.getColLeft(ac0);
    const ay = colHdrH + this.getRowTop(ar0);
    const aw = this.getColLeft(ac1) + this.getColWidth(ac1) - this.getColLeft(ac0);
    const ah = this.getRowTop(ar1) + this.getRowHeight(ar1) - this.getRowTop(ar0);

    this.activeBoxEl.setCssProps({
      "--os-x": `${ax}px`,
      "--os-y": `${ay}px`,
      "--os-w": `${aw}px`,
      "--os-h": `${ah}px`,
    });

    const matchesSingleMerge =
      activeMerge !== undefined &&
      sel.start.row === activeMerge.start.row &&
      sel.end.row === activeMerge.end.row &&
      sel.start.col === activeMerge.start.col &&
      sel.end.col === activeMerge.end.col;
    const isMulti =
      !matchesSingleMerge &&
      (sel.start.row !== sel.end.row || sel.start.col !== sel.end.col);
    this.selectionEl.toggleClass("os-hidden", !isMulti);
    if (isMulti) {
      const selLayer = this.getOverlayLayer(
        sel.end.row < frozenRows,
        sel.end.col < frozenCols,
      );
      if (this.selectionEl.parentElement !== selLayer) {
        selLayer.appendChild(this.selectionEl);
      }

      const sx = rowHdrW + this.getColLeft(sel.start.col);
      const sy = colHdrH + this.getRowTop(sel.start.row);
      const sw =
        this.getColLeft(sel.end.col) +
        this.getColWidth(sel.end.col) -
        this.getColLeft(sel.start.col);
      const sh =
        this.getRowTop(sel.end.row) +
        this.getRowHeight(sel.end.row) -
        this.getRowTop(sel.start.row);

      this.selectionEl.setCssProps({
        "--os-x": `${sx}px`,
        "--os-y": `${sy}px`,
        "--os-w": `${sw}px`,
        "--os-h": `${sh}px`,
      });
    }
  }

  private updateFillPreview(): void {
    if (!this.dragFillTarget) {
      this.fillPreviewEl.addClass("os-hidden");
      return;
    }
    const sheet = this.store.getActiveSheet();
    const frozenRows = sheet.frozenRows ?? 0;
    const frozenCols = sheet.frozenCols ?? 0;
    const tgt = normalizeRange(this.dragFillTarget);
    const fillLayer = this.getOverlayLayer(
      tgt.end.row < frozenRows,
      tgt.end.col < frozenCols,
    );
    if (this.fillPreviewEl.parentElement !== fillLayer) {
      fillLayer.appendChild(this.fillPreviewEl);
    }
    const x = this.getRowHeaderWidth() + this.getColLeft(tgt.start.col);
    const y = this.getColHeaderHeight() + this.getRowTop(tgt.start.row);
    const w =
      this.getColLeft(tgt.end.col) +
      this.getColWidth(tgt.end.col) -
      this.getColLeft(tgt.start.col);
    const h =
      this.getRowTop(tgt.end.row) +
      this.getRowHeight(tgt.end.row) -
      this.getRowTop(tgt.start.row);

    this.fillPreviewEl.removeClass("os-hidden");
    this.fillPreviewEl.setCssProps({
      "--os-x": `${x}px`,
      "--os-y": `${y}px`,
      "--os-w": `${w}px`,
      "--os-h": `${h}px`,
    });
  }

  private positionEditor(coord: CellCoord): void {
    const merge = this.store.getMergeAt(coord.row, coord.col);
    const r0 = merge ? merge.start.row : coord.row;
    const r1 = merge ? merge.end.row : coord.row;
    const c0 = merge ? merge.start.col : coord.col;
    const c1 = merge ? merge.end.col : coord.col;
    const x = this.getRowHeaderWidth() + this.getColLeft(c0);
    const y = this.getColHeaderHeight() + this.getRowTop(r0);
    const spanW = this.getColLeft(c1) + this.getColWidth(c1) - this.getColLeft(c0);
    const w = Math.max(spanW, 100);
    const h = this.getRowTop(r1) + this.getRowHeight(r1) - this.getRowTop(r0);

    this.editorEl.setCssProps({
      "--os-x": `${x}px`,
      "--os-y": `${y}px`,
      "--os-w": `${w}px`,
      "--os-h": `${h}px`,
    });
  }

  private coordFromClientPoint(clientX: number, clientY: number): CellCoord | null {
    const rect = this.viewportEl.getBoundingClientRect();
    const sheet = this.store.getActiveSheet();
    const contentX = clientX - rect.left + this.viewportEl.scrollLeft - this.getRowHeaderWidth();
    const contentY = clientY - rect.top + this.viewportEl.scrollTop - this.getColHeaderHeight();

    const col = clamp(
      lowerBound(this.colOffsets, Math.max(0, contentX)),
      0,
      sheet.colCount - 1,
    );
    const row = clamp(
      lowerBound(this.rowOffsets, Math.max(0, contentY)),
      0,
      sheet.rowCount - 1,
    );
    return { row, col };
  }

  private readCellDataset(el: Element): CellCoord | null {
    const row = Number.parseInt(el.getAttribute("data-row") ?? "-1", 10);
    const col = Number.parseInt(el.getAttribute("data-col") ?? "-1", 10);
    if (row < 0 || col < 0) return null;
    return { row, col };
  }

  private notifyEditState(): void {
    if (this.isEditing) {
      this.renderFormulaRefHighlights();
    }
    this.callbacks.onEditStateChange?.({
      active: this.isEditing,
      coord: { ...this.editCoord },
      value: this.editorEl.value,
    });
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }
}

/**
 * Binary search returning the largest index i where offsets[i] <= target.
 */
function lowerBound(offsets: Float64Array, target: number): number {
  let lo = 0;
  let hi = Math.max(0, offsets.length - 2);
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if ((offsets[mid] ?? 0) <= target) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function getEventElement(evt: UIEvent): Element | null {
  const node = evt.targetNode;
  if (!node) return null;
  if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
  return node.parentElement;
}

function asElement(target: EventTarget | null): Element | null {
  if (!target || typeof target !== "object" || !("nodeType" in target)) {
    return null;
  }
  const node = target as Node;
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : null;
}

export { DEFAULT_ROW_HEIGHT };
