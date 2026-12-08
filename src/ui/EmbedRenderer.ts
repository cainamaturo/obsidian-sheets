import type { Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  App,
  MarkdownRenderChild,
  TFile,
  editorInfoField,
  editorLivePreviewField,
  setIcon,
} from "obsidian";
import {
  formatCellValue,
  resolveEffectiveAlign,
  resolveEffectiveFormat,
  type FormatOptions,
} from "../format/formatter";
import { FormulaEngine } from "../formula/graph";
import { parseRangeAddress } from "../model/address";
import {
  getActiveSheet,
  getCell,
  getColumnMeta,
  getSheetByName,
  getSheetUsedBounds,
} from "../model/document";
import { parseWorkbookJson } from "../model/schema";
import { isCellError, type CellRange, type SheetData } from "../model/types";
import { renderCellDisplayContent } from "./cellContent";

const MAX_EMBED_ROWS = 50;
const MAX_EMBED_COLS = 20;
const SHEET_EMBED_LINE_RE = /!\[\[([^\]|#]+\.sheet)(?:#([^\]|]+))?(?:\|[^\]]*)?\]\]/i;

export interface ParsedSheetTarget {
  filePath: string;
  sheetName?: string;
  range?: CellRange;
}

export function parseSheetEmbedSrc(rawSrc: string): ParsedSheetTarget | null {
  const decoded = decodeURIComponent(rawSrc).trim();
  const hashIdx = decoded.indexOf("#");
  const filePart = (hashIdx === -1 ? decoded : decoded.slice(0, hashIdx)).trim();
  if (!filePart.toLowerCase().endsWith(".sheet")) return null;

  const subpath = hashIdx === -1 ? "" : decoded.slice(hashIdx + 1).trim();
  if (!subpath) return { filePath: filePart };

  const bangIdx = subpath.indexOf("!");
  if (bangIdx === -1) {
    // Either a range directly (#A1:D10) or a sheet tab name (#Summary)
    const asRange = parseRangeAddress(subpath);
    if (asRange) return { filePath: filePart, range: asRange };
    return { filePath: filePart, sheetName: subpath };
  }

  const sheetName = subpath.slice(0, bangIdx).trim() || undefined;
  const rangeStr = subpath.slice(bangIdx + 1).trim();
  const range = rangeStr ? (parseRangeAddress(rangeStr) ?? undefined) : undefined;
  return { filePath: filePart, sheetName, range };
}

async function renderSheetEmbedInto(
  containerEl: HTMLElement,
  app: App,
  file: TFile,
  target: ParsedSheetTarget,
  formatOptions: FormatOptions,
): Promise<void> {
  const raw = await app.vault.cachedRead(file);
  const parsed = parseWorkbookJson(raw);
  containerEl.empty();

  if (!parsed.ok) {
    containerEl.createDiv({
      cls: "os-embed-error",
      text: `Unable to render ${file.basename}: ${parsed.message}`,
    });
    return;
  }

  const wb = parsed.workbook;
  const engine = new FormulaEngine();
  engine.rebuild(wb);

  const sheet: SheetData =
    (target.sheetName ? getSheetByName(wb, target.sheetName) : undefined) ??
    getActiveSheet(wb);

  const used = getSheetUsedBounds(sheet);
  const startRow = target.range ? target.range.start.row : 0;
  const startCol = target.range ? target.range.start.col : 0;
  const rawEndRow = target.range ? target.range.end.row : used.maxRow;
  const rawEndCol = target.range ? target.range.end.col : used.maxCol;

  // Quiet embed header
  const headerEl = containerEl.createDiv({ cls: "os-embed-header" });
  const titleEl = headerEl.createSpan({ cls: "os-embed-title" });
  const iconEl = titleEl.createSpan({
    cls: "os-embed-icon",
    attr: { "aria-hidden": "true" },
  });
  setIcon(iconEl, "table");
  titleEl.createSpan({
    text:
      wb.sheets.length > 1 ? `${file.basename} · ${sheet.name}` : file.basename,
  });

  const openBtn = headerEl.createEl("button", {
    cls: "os-embed-open-btn",
    text: "Open",
    attr: { type: "button", "aria-label": `Open ${file.basename}` },
  });
  openBtn.addEventListener("click", (evt) => {
    evt.preventDefault();
    evt.stopPropagation();
    void app.workspace.openLinkText(
      file.path,
      "",
      evt.metaKey || evt.ctrlKey,
    );
  });

  if (rawEndRow < startRow || rawEndCol < startCol) {
    containerEl.createDiv({ cls: "os-embed-empty", text: "Empty sheet" });
    return;
  }

  const endRow = Math.min(rawEndRow, startRow + MAX_EMBED_ROWS - 1);
  const endCol = Math.min(rawEndCol, startCol + MAX_EMBED_COLS - 1);
  const truncatedRows = rawEndRow > endRow;

  const wrapEl = containerEl.createDiv({
    cls: "os-embed-table-wrap",
    attr: {
      tabindex: "0",
      role: "region",
      "aria-label": `${file.basename} ${sheet.name} preview`,
    },
  });

  const tableEl = wrapEl.createEl("table", { cls: "os-embed-table" });
  const hasHeader = (sheet.frozenRows ?? 0) > 0 && startRow === 0;

  const theadEl = hasHeader ? tableEl.createEl("thead") : null;
  const tbodyEl = tableEl.createEl("tbody");

  for (let r = startRow; r <= endRow; r++) {
    const isHeaderRow = hasHeader && r === startRow;
    const rowEl = (isHeaderRow && theadEl ? theadEl : tbodyEl).createEl("tr");

    for (let c = startCol; c <= endCol; c++) {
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
      if (typeof val === "number") td.addClass("os-numeric");
      if (isCellError(val)) td.addClass("os-cell-error");
      if (cell?.s?.bold) td.addClass("os-bold");
      if (cell?.s?.italic) td.addClass("os-italic");
      if (cell?.s?.strike) td.addClass("os-strike");
      if (cell?.s?.bg) td.addClass(`os-bg-${cell.s.bg}`);
      if (cell?.s?.fg) td.addClass(`os-fg-${cell.s.fg}`);

      renderCellDisplayContent(td, display, app, file.path);
    }
  }

  if (truncatedRows) {
    const total = rawEndRow - startRow + 1;
    containerEl.createDiv({
      cls: "os-embed-footer",
      text: `Showing first ${MAX_EMBED_ROWS} of ${total} rows`,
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
    );
  }
}

class LivePreviewSheetWidget extends WidgetType {
  constructor(
    private readonly app: App,
    private readonly file: TFile,
    private readonly target: ParsedSheetTarget,
    private readonly formatOptions: FormatOptions,
  ) {
    super();
  }

  override eq(other: LivePreviewSheetWidget): boolean {
    return (
      other.file.path === this.file.path &&
      other.file.stat.mtime === this.file.stat.mtime &&
      other.target.sheetName === this.target.sheetName &&
      JSON.stringify(other.target.range) === JSON.stringify(this.target.range)
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const el = view.dom.ownerDocument.createElement("div");
    el.className = "os-sheet-embed os-sheet-embed-lp";
    void renderSheetEmbedInto(
      el,
      this.app,
      this.file,
      this.target,
      this.formatOptions,
    );
    return el;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

export function createLivePreviewEmbedExtension(
  app: App,
  getFormatOptions: () => FormatOptions,
): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }

      update(update: ViewUpdate): void {
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged
        ) {
          this.decorations = this.build(update.view);
        }
      }

      private build(view: EditorView): DecorationSet {
        if (!view.state.field(editorLivePreviewField, false)) {
          return Decoration.none;
        }
        const sourcePath =
          view.state.field(editorInfoField, false)?.file?.path ?? "";
        const sel = view.state.selection.main;
        const widgets: Array<{ from: number; to: number; deco: Decoration }> = [];

        for (const { from, to } of view.visibleRanges) {
          let pos = from;
          while (pos <= to) {
            const line = view.state.doc.lineAt(pos);
            const match = SHEET_EMBED_LINE_RE.exec(line.text);
            if (match && match[1]) {
              const start = line.from + match.index;
              const end = start + match[0].length;
              // Reveal raw wikilink when cursor touches the embed range
              const cursorInside = sel.from <= end && sel.to >= start;
              if (!cursorInside) {
                const rawSrc = match[2] ? `${match[1]}#${match[2]}` : match[1];
                const target = parseSheetEmbedSrc(rawSrc);
                if (target) {
                  const dest = app.metadataCache.getFirstLinkpathDest(
                    target.filePath,
                    sourcePath,
                  );
                  if (dest instanceof TFile) {
                    widgets.push({
                      from: start,
                      to: end,
                      deco: Decoration.replace({
                        widget: new LivePreviewSheetWidget(
                          app,
                          dest,
                          target,
                          getFormatOptions(),
                        ),
                        block: false,
                      }),
                    });
                  }
                }
              }
            }
            pos = line.to + 1;
          }
        }

        return Decoration.set(
          widgets.map((w) => w.deco.range(w.from, w.to)),
          true,
        );
      }
    },
    {
      decorations: (plugin) => plugin.decorations,
    },
  );
}
