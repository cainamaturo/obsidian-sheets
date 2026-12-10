import {
  App,
  Component,
  MarkdownRenderChild,
  TFile,
  setIcon,
} from "obsidian";
import {
  formatCellValue,
  resolveEffectiveAlign,
  resolveEffectiveFormat,
  type FormatOptions,
} from "../format/formatter";
import { FormulaEngine, type ExchangeRateProvider } from "../formula/graph";
import { t } from "../i18n/index";
import { parseRangeAddress } from "../model/address";
import {
  getActiveSheet,
  getCell,
  getColumnMeta,
  getSheetByName,
  getSheetUsedBounds,
} from "../model/document";
import { parseSheetMerges } from "../model/merges";
import { parseWorkbookJson } from "../model/schema";
import { isCellError, type CellRange, type SheetData } from "../model/types";
import { renderCellDisplayContent } from "./cellContent";
import { applyCellVisualStyles } from "./cellStyles";

const MAX_EMBED_ROWS = 50;
const MAX_EMBED_COLS = 20;

export interface ParsedSheetTarget {
  filePath: string;
  sheetName?: string;
  range?: CellRange;
}

export interface EmbedContext {
  app: App;
  containerEl: HTMLElement;
  sourcePath: string;
}

interface ObsidianEmbedRegistry {
  isExtensionRegistered?: (ext: string) => boolean;
  registerExtension: (
    ext: string,
    creator: (ctx: EmbedContext, file: TFile, subpath: string) => Component,
  ) => void;
  unregisterExtension: (ext: string) => void;
}

export function parseSheetSubpath(
  filePath: string,
  rawSubpath: string,
): ParsedSheetTarget {
  const cleaned = rawSubpath.replace(/^#/, "").trim();
  if (!cleaned) return { filePath };

  const bangIdx = cleaned.indexOf("!");
  if (bangIdx === -1) {
    const asRange = parseRangeAddress(cleaned);
    if (asRange) return { filePath, range: asRange };
    return { filePath, sheetName: cleaned };
  }

  const sheetName = cleaned.slice(0, bangIdx).trim() || undefined;
  const rangeStr = cleaned.slice(bangIdx + 1).trim();
  const range = rangeStr ? (parseRangeAddress(rangeStr) ?? undefined) : undefined;
  return { filePath, sheetName, range };
}

export function parseSheetEmbedSrc(rawSrc: string): ParsedSheetTarget | null {
  const decoded = decodeURIComponent(rawSrc).trim();
  const hashIdx = decoded.indexOf("#");
  const filePart = (hashIdx === -1 ? decoded : decoded.slice(0, hashIdx)).trim();
  if (!filePart.toLowerCase().endsWith(".sheet")) return null;
  const subpath = hashIdx === -1 ? "" : decoded.slice(hashIdx + 1);
  return parseSheetSubpath(filePart, subpath);
}

async function renderSheetEmbedInto(
  containerEl: HTMLElement,
  app: App,
  file: TFile,
  target: ParsedSheetTarget,
  formatOptions: FormatOptions,
  getExchangeRate?: ExchangeRateProvider,
): Promise<void> {
  const raw = await app.vault.cachedRead(file);
  const parsed = parseWorkbookJson(raw);
  containerEl.empty();

  if (!parsed.ok) {
    containerEl.createDiv({
      cls: "os-embed-error",
      text: t("emb.err", { name: file.basename, msg: parsed.message }),
    });
    return;
  }

  const wb = parsed.workbook;
  const engine = new FormulaEngine(getExchangeRate);
  engine.rebuild(wb);

  const sheet: SheetData =
    (target.sheetName ? getSheetByName(wb, target.sheetName) : undefined) ??
    getActiveSheet(wb);

  const used = getSheetUsedBounds(sheet);
  const startRow = target.range ? target.range.start.row : 0;
  const startCol = target.range ? target.range.start.col : 0;
  const rawEndRow = target.range ? target.range.end.row : used.maxRow;
  const rawEndCol = target.range ? target.range.end.col : used.maxCol;

  const openSheet = (evt: MouseEvent): void => {
    evt.preventDefault();
    evt.stopPropagation();
    void app.workspace.openLinkText(
      file.path,
      "",
      evt.metaKey || evt.ctrlKey,
    );
  };

  const headerEl = containerEl.createDiv({ cls: "os-embed-header" });
  const titleEl = headerEl.createEl("button", {
    cls: "clickable-icon os-embed-title",
    attr: { type: "button", "aria-label": t("emb.openFile", { name: file.basename }) },
  });
  const iconEl = titleEl.createSpan({
    cls: "os-embed-icon",
    attr: { "aria-hidden": "true" },
  });
  setIcon(iconEl, "table");
  titleEl.createSpan({
    text:
      wb.sheets.length > 1 ? `${file.basename} · ${sheet.name}` : file.basename,
  });
  titleEl.addEventListener("click", openSheet);

  const openBtn = headerEl.createEl("button", {
    cls: "clickable-icon os-embed-open-btn",
    attr: { type: "button", "aria-label": t("emb.openFile", { name: file.basename }) },
  });
  const openIcon = openBtn.createSpan({
    cls: "os-embed-open-icon",
    attr: { "aria-hidden": "true" },
  });
  setIcon(openIcon, "arrow-up-right");
  openBtn.createSpan({ text: t("emb.open") });
  openBtn.addEventListener("click", openSheet);

  if (rawEndRow < startRow || rawEndCol < startCol) {
    containerEl.createDiv({ cls: "os-embed-empty", text: t("emb.empty") });
    return;
  }

  const endRow = Math.min(rawEndRow, startRow + MAX_EMBED_ROWS - 1);
  const endCol = Math.min(rawEndCol, startCol + MAX_EMBED_COLS - 1);
  const truncatedRows = rawEndRow > endRow;

  const wrapLabelId = `os-embed-label-${Math.random().toString(36).slice(2, 8)}`;
  containerEl.createSpan({
    cls: "os-sr-only",
    text: `${file.basename} ${sheet.name} preview`,
    attr: { id: wrapLabelId },
  });
  const wrapEl = containerEl.createDiv({
    cls: "os-embed-table-wrap",
    attr: {
      tabindex: "0",
      role: "region",
      "aria-labelledby": wrapLabelId,
    },
  });

  const tableEl = wrapEl.createEl("table", { cls: "os-embed-table" });
  const hasHeader = (sheet.frozenRows ?? 0) > 0 && startRow === 0;

  const theadEl = hasHeader ? tableEl.createEl("thead") : null;
  const tbodyEl = tableEl.createEl("tbody");

  const merges = parseSheetMerges(sheet);
  const anchorMap = new Map<string, CellRange>();
  const coveredSet = new Set<string>();
  for (const m of merges) {
    anchorMap.set(`${m.start.row},${m.start.col}`, m);
    for (let mr = m.start.row; mr <= m.end.row; mr++) {
      for (let mc = m.start.col; mc <= m.end.col; mc++) {
        if (mr === m.start.row && mc === m.start.col) continue;
        coveredSet.add(`${mr},${mc}`);
      }
    }
  }

  for (let r = startRow; r <= endRow; r++) {
    const isHeaderRow = hasHeader && r === startRow;
    const rowEl = (isHeaderRow && theadEl ? theadEl : tbodyEl).createEl("tr");

    for (let c = startCol; c <= endCol; c++) {
      const key = `${r},${c}`;
      if (coveredSet.has(key)) continue;

      const cell = getCell(sheet, r, c);
      const colMeta = getColumnMeta(sheet, c);
      const val = engine.getValue(sheet, r, c);
      const fmt = resolveEffectiveFormat(cell?.s, colMeta);
      const align = resolveEffectiveAlign(val, cell?.s, colMeta);
      const display = formatCellValue(val, fmt, formatOptions);

      const cellTag = isHeaderRow ? "th" : "td";
      const td = rowEl.createEl(cellTag, {
        cls: `os-embed-cell os-align-${align}`,
      });
      const merge = anchorMap.get(key);
      if (merge) {
        const colSpan = Math.min(merge.end.col, endCol) - c + 1;
        const rowSpan = Math.min(merge.end.row, endRow) - r + 1;
        if (colSpan > 1) td.setAttribute("colspan", String(colSpan));
        if (rowSpan > 1) td.setAttribute("rowspan", String(rowSpan));
      }
      if (typeof val === "number") td.addClass("os-numeric");
      if (isCellError(val)) td.addClass("os-cell-error");
      applyCellVisualStyles(td, cell?.s);

      renderCellDisplayContent(td, display, app, file.path);
    }
  }

  if (truncatedRows) {
    const total = rawEndRow - startRow + 1;
    containerEl.createDiv({
      cls: "os-embed-footer",
      text: t("emb.trunc", { shown: MAX_EMBED_ROWS, total }),
    });
  }
}

export class SheetEmbedChild extends MarkdownRenderChild {
  constructor(
    containerEl: HTMLElement,
    private readonly app: App,
    private readonly file: TFile,
    private readonly target: ParsedSheetTarget,
    private readonly getFormatOptions: () => FormatOptions,
    private readonly getExchangeRate?: ExchangeRateProvider,
  ) {
    super(containerEl);
  }

  override onload(): void {
    void this.render();
    this.registerEvent(
      this.app.vault.on("modify", (modified) => {
        if (modified instanceof TFile && modified.path === this.file.path) {
          void this.render();
        }
      }),
    );
  }

  private async render(): Promise<void> {
    await renderSheetEmbedInto(
      this.containerEl,
      this.app,
      this.file,
      this.target,
      this.getFormatOptions(),
      this.getExchangeRate,
    );
  }
}

/**
 * Native Obsidian embed component (matches how Canvas and Bases embed
 * inside both Live Preview and Reading View).
 */
class SheetNativeEmbed extends Component {
  private readonly target: ParsedSheetTarget;
  private readonly bodyEl: HTMLElement;

  constructor(
    private readonly ctx: EmbedContext,
    private readonly file: TFile,
    subpath: string,
    private readonly getFormatOptions: () => FormatOptions,
    private readonly getExchangeRate?: ExchangeRateProvider,
  ) {
    super();
    this.target = parseSheetSubpath(file.path, subpath);
    this.ctx.containerEl.empty();
    this.ctx.containerEl.addClass("os-sheet-embed");
    this.bodyEl = this.ctx.containerEl.createDiv({ cls: "os-sheet-embed-body" });
  }

  async loadFile(): Promise<void> {
    await renderSheetEmbedInto(
      this.bodyEl,
      this.ctx.app,
      this.file,
      this.target,
      this.getFormatOptions(),
      this.getExchangeRate,
    );
  }

  override onload(): void {
    void this.loadFile();
    this.registerEvent(
      this.ctx.app.vault.on("modify", (modified) => {
        if (modified instanceof TFile && modified.path === this.file.path) {
          void this.loadFile();
        }
      }),
    );
  }
}

/**
 * Registers `.sheet` with Obsidian's embedRegistry when available so
 * `![[file.sheet]]`, `![[file.sheet#Tab]]`, and `![[file.sheet#Tab!A1:D10]]`
 * render natively in both Live Preview and Reading View.
 * Returns an unregister callback for clean plugin teardown.
 */
export function registerNativeSheetEmbed(
  app: App,
  getFormatOptions: () => FormatOptions,
  getExchangeRate?: ExchangeRateProvider,
): (() => void) | null {
  const maybeApp = app as unknown as { embedRegistry?: ObsidianEmbedRegistry };
  const registry = maybeApp.embedRegistry;
  if (
    !registry ||
    typeof registry.registerExtension !== "function" ||
    typeof registry.unregisterExtension !== "function"
  ) {
    return null;
  }

  if (registry.isExtensionRegistered?.("sheet")) {
    return null;
  }

  try {
    registry.registerExtension("sheet", (ctx, file, subpath) => {
      return new SheetNativeEmbed(
        ctx,
        file,
        subpath,
        getFormatOptions,
        getExchangeRate,
      );
    });
    return () => {
      registry.unregisterExtension("sheet");
    };
  } catch {
    return null;
  }
}
