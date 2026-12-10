import {
  Menu,
  Notice,
  TextFileView,
  WorkspaceLeaf,
  normalizePath,
  setIcon,
  type ViewStateResult,
} from "obsidian";
import { t, type TranslationKey } from "../i18n/index";
import { getLocaleMeta } from "../i18n/localeMeta";
import { sheetToCsv } from "../io/csv";
import {
  sheetToHtml,
  sheetToJson,
  sheetToOdt,
  sheetToPdf,
  sheetToPlainText,
  sheetToTsv,
  workbookToOds,
  workbookToXlsx,
} from "../io/exporters";
import { sheetToMarkdown } from "../io/markdown";
import type SheetsPlugin from "../main";
import { serializeWorkbook, uniqueSheetName } from "../model/document";
import {
  convertLegacyFortuneSheet,
  parseWorkbookJson,
  type ParseWorkbookResult,
} from "../model/schema";
import {
  resolveEffectiveCsvDelimiter,
  resolveEffectiveCurrency,
  resolveEffectiveLocale,
  settingsToFormatOptions,
} from "../settings";
import { type MergeMode, WorkbookStore } from "../state/store";
import { FindBar } from "../ui/FindBar";
import { FormulaBar } from "../ui/FormulaBar";
import { ImportSpreadsheetModal } from "../ui/ImportSpreadsheetModal";
import {
  openCellContextMenu,
  openColumnContextMenu,
  openRowContextMenu,
  runMergeWithConfirm,
} from "../ui/menus";
import { MobileBar } from "../ui/MobileBar";
import { PopoverManager } from "../ui/Popover";
import { SheetTabs } from "../ui/SheetTabs";
import { SheetToolbar } from "../ui/SheetToolbar";
import { VirtualGrid } from "../ui/VirtualGrid";

export const VIEW_TYPE_SHEET = "sheets-view";

const AUTOSAVE_DELAY_MS = 1000;

export class SheetView extends TextFileView {
  private store: WorkbookStore | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private popovers: PopoverManager | null = null;
  private toolbar: SheetToolbar | null = null;
  private formulaBar: FormulaBar | null = null;
  private findBar: FindBar | null = null;
  private grid: VirtualGrid | null = null;
  private sheetTabs: SheetTabs | null = null;
  private mobileBar: MobileBar | null = null;
  private canSave = false;
  private lastSerialized = "";
  private saveTimer: number | null = null;
  private rootEl: HTMLElement | null = null;
  private readOnly = false;
  private modeActionBtn: HTMLElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: SheetsPlugin,
  ) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE_SHEET;
  }

  override getDisplayText(): string {
    return this.file?.basename ?? "Untitled";
  }

  override getIcon(): string {
    return "table";
  }

  getStore(): WorkbookStore | null {
    return this.store;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  toggleReadOnly(): void {
    this.setReadOnly(!this.readOnly);
  }

  setReadOnly(next: boolean): void {
    if (this.readOnly === next) return;
    this.readOnly = next;
    if (next) {
      this.grid?.commitEdit();
      this.popovers?.close();
    }
    this.syncReadOnlyUI();
    this.app.workspace.requestSaveLayout();
  }

  override getState(): Record<string, unknown> {
    return {
      ...super.getState(),
      mode: this.readOnly ? "preview" : "source",
    };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    if (state && typeof state === "object" && "mode" in state) {
      const mode = (state as { mode?: unknown }).mode;
      this.readOnly = mode === "preview";
      this.syncReadOnlyUI();
    }
  }

  override getViewData(): string {
    if (!this.canSave || !this.store) {
      return this.data;
    }
    const serialized = serializeWorkbook(this.store.getWorkbook());
    this.lastSerialized = serialized;
    return serialized;
  }

  override setViewData(data: string, clear: boolean): void {
    if (!clear && this.store && data === this.lastSerialized) {
      return;
    }

    this.cancelPendingSave();
    const parsed = parseWorkbookJson(data);
    if (!parsed.ok) {
      this.canSave = false;
      this.teardownUI();
      this.teardownStore();
      this.renderErrorState(parsed);
      return;
    }

    this.canSave = true;
    this.lastSerialized = data;

    if (this.store && !clear) {
      this.store.replaceWorkbook(parsed.workbook, { preserveSelection: true });
      this.grid?.refreshAll();
      return;
    }

    this.teardownUI();
    this.teardownStore();
    this.store = new WorkbookStore(parsed.workbook, (from, to) =>
      this.plugin.exchangeRates.getRate(from, to),
    );
    this.unsubscribeStore = this.store.subscribe((evt) => {
      if (evt.type === "cells" || evt.type === "structure" || evt.type === "sheet") {
        if (this.store?.isDirty()) {
          this.scheduleSave();
        }
      }
    });

    this.mountUI();
  }

  override clear(): void {
    this.cancelPendingSave();
    this.canSave = false;
    this.lastSerialized = "";
    this.teardownUI();
    this.teardownStore();
    this.rootEl?.empty();
  }

  override async onOpen(): Promise<void> {
    await super.onOpen();
    this.contentEl.empty();
    this.contentEl.addClass("os-view-content");
    this.rootEl = this.contentEl.createDiv({ cls: "os-sheet-root" });
    this.applyDisplayClasses();

    // Top-lane actions placed beside Obsidian's native 3-dot pane menu
    this.addAction("search", t("bar.findAria"), () => {
      this.findBar?.toggle();
    });
    const exportBtn = this.addAction("download", t("exp.title"), () => {
      this.toggleExportPopover(exportBtn);
    });
    exportBtn.setAttribute("aria-haspopup", "menu");
    exportBtn.setAttribute("aria-expanded", "false");
    this.modeActionBtn = this.addAction("book-open", t("view.readMode"), () => {
      this.toggleReadOnly();
    });
    this.syncReadOnlyUI();

    this.registerDomEvent(
      this.contentEl,
      "keydown",
      (evt) => {
        if (!this.grid || this.grid.isCurrentlyEditing()) return;
        const mod = evt.ctrlKey || evt.metaKey;
        if (!mod) return;
        if (
          evt.key === "+" ||
          evt.key === "=" ||
          evt.code === "Equal" ||
          evt.code === "NumpadAdd"
        ) {
          evt.preventDefault();
          evt.stopPropagation();
          this.grid.stepZoom(1);
        } else if (
          evt.key === "-" ||
          evt.key === "_" ||
          evt.code === "Minus" ||
          evt.code === "NumpadSubtract"
        ) {
          evt.preventDefault();
          evt.stopPropagation();
          this.grid.stepZoom(-1);
        } else if (
          evt.key === "0" ||
          evt.code === "Digit0" ||
          evt.code === "Numpad0"
        ) {
          evt.preventDefault();
          evt.stopPropagation();
          this.grid.resetZoom();
        }
      },
      { capture: true },
    );

    await Promise.resolve();
  }

  override onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source);
    if (!this.store) return;
    const sheet = this.store.getActiveSheet();

    menu.addSeparator();

    if (!this.readOnly) {
      menu.addItem((item) =>
        item
          .setTitle(sheet.frozenRows ? t("menu.unfreeze") : t("menu.freezeFirst"))
          .setIcon(sheet.frozenRows ? "pin-off" : "pin")
          .onClick(() => {
            this.store?.setFrozen(sheet.frozenRows ? 0 : 1, undefined);
          }),
      );

      menu.addItem((item) =>
        item
          .setTitle(t("menu.add25Rows"))
          .setIcon("rows-3")
          .onClick(() => {
            const cur = this.store?.getActiveSheet();
            if (cur) this.store?.insertRows(cur.rowCount, 25);
          }),
      );

      menu.addItem((item) =>
        item
          .setTitle(t("menu.addColRight"))
          .setIcon("columns-3")
          .onClick(() => {
            const cur = this.store?.getActiveSheet();
            if (cur) this.store?.insertCols(cur.colCount, 1);
          }),
      );

      menu.addSeparator();
    }

    menu.addItem((item) =>
      item
        .setTitle(t("menu.copySelMd"))
        .setIcon("copy")
        .onClick(() => {
          void this.copySelectionAsMarkdown();
        }),
    );

    if (!this.readOnly) {
      menu.addItem((item) =>
        item
          .setTitle(t("menu.importSheet"))
          .setIcon("upload")
          .onClick(() => {
            this.openImportModal();
          }),
      );
    }
  }

  override async onClose(): Promise<void> {
    this.flushPendingSave();
    this.teardownUI();
    this.teardownStore();
    this.contentEl.empty();
    this.rootEl = null;
    await super.onClose();
  }

  onSettingsChanged(): void {
    this.applyDisplayClasses();
    this.store?.recalculateFormulas();
    this.grid?.refreshAll();
    this.formulaBar?.refreshDisplay();
  }

  onExchangeRatesUpdated(): void {
    this.store?.recalculateFormulas();
  }

  async copySelectionAsMarkdown(): Promise<void> {
    if (!this.store || !this.rootEl) return;
    const sheet = this.store.getActiveSheet();
    const sel = this.store.getSelection();
    const isMulti = sel.start.row !== sel.end.row || sel.start.col !== sel.end.col;
    const md = sheetToMarkdown(
      sheet,
      (r, c) => this.store!.getEvaluatedValue(r, c, sheet),
      settingsToFormatOptions(this.plugin.settings),
      isMulti ? { range: sel } : undefined,
    );
    if (!md.trim()) {
      new Notice(t("ntc.emptySel"));
      return;
    }
    try {
      await this.rootEl.win.navigator.clipboard.writeText(md);
      new Notice(t("ntc.copiedMd"));
    } catch {
      new Notice(t("ntc.clipErr"));
    }
  }

  async exportToMarkdownFile(): Promise<void> {
    if (!this.store || !this.file) return;
    const sheet = this.store.getActiveSheet();
    const md = sheetToMarkdown(
      sheet,
      (r, c) => this.store!.getEvaluatedValue(r, c, sheet),
      settingsToFormatOptions(this.plugin.settings),
      { includeFormulaNotes: true },
    );
    if (!md.trim()) {
      new Notice(t("ntc.emptySheet"));
      return;
    }

    const parentPath = this.file.parent?.path ?? "";
    const base = `${this.file.basename}${this.store.getWorkbook().sheets.length > 1 ? ` - ${sheet.name}` : ""}`;
    const targetPath = await this.createUniqueVaultFile(parentPath, base, "md", md);
    new Notice(t("ntc.expMd", { path: targetPath }));
  }

  async exportToCsvFile(): Promise<void> {
    if (!this.store || !this.file) return;
    const sheet = this.store.getActiveSheet();
    const delimiter = resolveEffectiveCsvDelimiter(this.plugin.settings);
    const csv = sheetToCsv(
      sheet,
      (r, c) => this.store!.getEvaluatedValue(r, c, sheet),
      settingsToFormatOptions(this.plugin.settings),
      { delimiter },
    );
    if (!csv.trim()) {
      new Notice(t("ntc.emptySheet"));
      return;
    }

    const parentPath = this.file.parent?.path ?? "";
    const base = `${this.file.basename}${this.store.getWorkbook().sheets.length > 1 ? ` - ${sheet.name}` : ""}`;
    const targetPath = await this.createUniqueVaultFile(parentPath, base, "csv", csv);
    new Notice(t("ntc.expCsv", { path: targetPath }));
  }

  async exportToFormat(
    format: "csv" | "tsv" | "md" | "json" | "txt" | "html" | "xlsx" | "ods" | "odt" | "pdf",
  ): Promise<void> {
    if (!this.store || !this.file) return;
    if (format === "md") {
      await this.exportToMarkdownFile();
      return;
    }
    if (format === "csv") {
      await this.exportToCsvFile();
      return;
    }

    const wb = this.store.getWorkbook();
    const sheet = this.store.getActiveSheet();
    const fmtOpts = settingsToFormatOptions(this.plugin.settings);
    const getVal = (s: typeof sheet, r: number, c: number) =>
      this.store!.getEvaluatedValue(r, c, s);
    const parentPath = this.file.parent?.path ?? "";
    const isMultiSheetFormat = format === "xlsx" || format === "ods";
    const base = isMultiSheetFormat
      ? this.file.basename
      : `${this.file.basename}${wb.sheets.length > 1 ? ` - ${sheet.name}` : ""}`;

    let targetPath: string;
    if (format === "xlsx") {
      const bin = workbookToXlsx(wb, getVal);
      targetPath = await this.createUniqueVaultBinaryFile(parentPath, base, "xlsx", bin);
    } else if (format === "ods") {
      const bin = workbookToOds(wb, getVal, fmtOpts);
      targetPath = await this.createUniqueVaultBinaryFile(parentPath, base, "ods", bin);
    } else if (format === "odt") {
      const bin = sheetToOdt(sheet, getVal, fmtOpts, base);
      targetPath = await this.createUniqueVaultBinaryFile(parentPath, base, "odt", bin);
    } else if (format === "pdf") {
      const bin = sheetToPdf(sheet, getVal, fmtOpts, base);
      targetPath = await this.createUniqueVaultBinaryFile(parentPath, base, "pdf", bin);
    } else {
      let text = "";
      if (format === "tsv") text = sheetToTsv(sheet, getVal, fmtOpts);
      else if (format === "json") text = sheetToJson(sheet, getVal, fmtOpts);
      else if (format === "txt") text = sheetToPlainText(sheet, getVal, fmtOpts);
      else text = sheetToHtml(sheet, getVal, fmtOpts, base);
      targetPath = await this.createUniqueVaultFile(parentPath, base, format, text);
    }

    new Notice(t("ntc.expTo", { path: targetPath }));
  }

  private toggleExportPopover(anchorEl: HTMLElement): void {
    if (!this.popovers || !this.store) return;
    this.popovers.toggle(
      "export-menu",
      anchorEl,
      (panel, close) => {
        const entries: Array<{
          labelKey: TranslationKey;
          ext: "csv" | "tsv" | "md" | "json" | "txt" | "html" | "xlsx" | "ods" | "odt" | "pdf";
        }> = [
          { labelKey: "exp.csv", ext: "csv" },
          { labelKey: "exp.tsv", ext: "tsv" },
          { labelKey: "exp.md", ext: "md" },
          { labelKey: "exp.json", ext: "json" },
          { labelKey: "exp.txt", ext: "txt" },
          { labelKey: "exp.html", ext: "html" },
          { labelKey: "exp.xlsx", ext: "xlsx" },
          { labelKey: "exp.ods", ext: "ods" },
          { labelKey: "exp.odt", ext: "odt" },
          { labelKey: "exp.pdf", ext: "pdf" },
        ];

        for (const item of entries) {
          const btn = panel.createEl("button", {
            cls: "os-pop-item",
            text: t(item.labelKey),
            attr: { type: "button", role: "menuitem" },
          });
          btn.addEventListener("click", () => {
            close();
            void this.exportToFormat(item.ext);
          });
        }

        panel.createDiv({ cls: "os-pop-divider" });

        const copyMdBtn = panel.createEl("button", {
          cls: "os-pop-item",
          text: t("menu.copySelMd"),
          attr: { type: "button", role: "menuitem" },
        });
        copyMdBtn.addEventListener("click", () => {
          close();
          void this.copySelectionAsMarkdown();
        });
      },
      { role: "menu", alignEnd: true, label: t("exp.title") },
    );
  }

  openImportModal(): void {
    if (!this.store) return;
    const defaultDec = getLocaleMeta(
      resolveEffectiveLocale(this.plugin.settings),
    ).decimalSep;

    new ImportSpreadsheetModal(this.app, {
      allowTabsDestination: true,
      defaultDecimalSep: defaultDec,
      onConfirm: ({ baseName, sheets, destination }) => {
        if (sheets.length === 0) return;
        if (destination === "new-file") {
          void this.plugin.createSheetFromWorkbook(
            {
              version: 1,
              activeSheet: sheets[0]?.id,
              sheets,
            },
            this.file?.parent?.path,
            baseName,
          );
          return;
        }
        if (!this.store) return;
        const nextWb = structuredClone(this.store.getWorkbook());
        let firstImportedId: string | undefined;
        for (const incoming of sheets) {
          const clone = structuredClone(incoming);
          clone.name = uniqueSheetName(nextWb, clone.name);
          nextWb.sheets.push(clone);
          firstImportedId ??= clone.id;
        }
        if (firstImportedId) nextWb.activeSheet = firstImportedId;
        this.store.replaceWorkbook(nextWb);
        this.scheduleSave();
        new Notice(
          sheets.length === 1
            ? t("ntc.impTab", { name: nextWb.sheets[nextWb.sheets.length - 1]!.name })
            : t("ntc.impSheets", { count: sheets.length }),
        );
      },
    }).open();
  }

  private async createUniqueVaultBinaryFile(
    folder: string,
    baseName: string,
    ext: string,
    bytes: Uint8Array,
  ): Promise<string> {
    const safeBase = baseName.replace(/[\\/:*?"<>|]/g, "-").trim() || "Export";
    const prefix = folder && folder !== "/" ? `${folder}/` : "";
    let candidate = normalizePath(`${prefix}${safeBase}.${ext}`);
    let counter = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = normalizePath(`${prefix}${safeBase} ${counter}.${ext}`);
      counter++;
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await this.app.vault.createBinary(candidate, copy.buffer);
    return candidate;
  }

  private async createUniqueVaultFile(
    folder: string,
    baseName: string,
    ext: string,
    content: string,
  ): Promise<string> {
    const safeBase = baseName.replace(/[\\/:*?"<>|]/g, "-").trim() || "Export";
    const prefix = folder && folder !== "/" ? `${folder}/` : "";
    let candidate = normalizePath(`${prefix}${safeBase}.${ext}`);
    let counter = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = normalizePath(`${prefix}${safeBase} ${counter}.${ext}`);
      counter++;
    }
    await this.app.vault.create(candidate, content);
    return candidate;
  }

  private applyDisplayClasses(): void {
    if (!this.rootEl) return;
    const s = this.plugin.settings;
    this.rootEl.toggleClass("os-hide-toolbar", !s.showToolbar);
    this.rootEl.toggleClass("os-hide-formula-bar", !s.showFormulaBar);
    this.rootEl.toggleClass("os-hide-tabs", !s.showSheetTabs);
    this.rootEl.toggleClass("os-hide-summary", !s.showStatusSummary);
    this.rootEl.toggleClass("os-no-gridlines", !s.showGridlines);
    this.rootEl.toggleClass("os-hide-add-btns", !s.showAddButtons);
    this.rootEl.toggleClass("os-hide-mobile-bar", !s.showMobileBar);
    this.rootEl.toggleClass("os-striped", s.stripedRows);
    this.rootEl.toggleClass("os-compact", s.rowDensity === "compact");
    this.rootEl.toggleClass("os-read-only", this.readOnly);
  }

  private syncReadOnlyUI(): void {
    this.rootEl?.toggleClass("os-read-only", this.readOnly);
    if (this.modeActionBtn) {
      setIcon(this.modeActionBtn, this.readOnly ? "pencil" : "book-open");
      this.modeActionBtn.setAttribute(
        "aria-label",
        this.readOnly ? t("view.editMode") : t("view.readMode"),
      );
    }
    this.grid?.refreshAll();
  }

  private mountUI(): void {
    if (!this.rootEl || !this.store) return;
    this.rootEl.empty();
    this.applyDisplayClasses();

    const toolbarHost = this.rootEl.createDiv({ cls: "os-toolbar-host" });
    const formulaHost = this.rootEl.createDiv({ cls: "os-formula-host" });
    const findHost = this.rootEl.createDiv({ cls: "os-find-host" });
    const gridHost = this.rootEl.createDiv({ cls: "os-grid-host" });
    const tabsHost = this.rootEl.createDiv({ cls: "os-tabs-host" });
    const mobileHost = this.rootEl.createDiv({ cls: "os-mobile-host" });

    this.grid = new VirtualGrid(gridHost, this.app, this.store, {
      getFormatOptions: () => settingsToFormatOptions(this.plugin.settings),
      getSourcePath: () => this.file?.path ?? "",
      getRowBaseHeight: () =>
        this.plugin.settings.rowDensity === "compact" ? 26 : 32,
      getShowColumnHeaders: () => this.plugin.settings.showColumnHeaders,
      getShowRowHeaders: () => this.plugin.settings.showRowHeaders,
      isLocalizedFormulas: () => this.plugin.settings.localizedFormulas,
      isReadOnly: () => this.readOnly,
      onZoomChange: (zoom) => {
        this.toolbar?.syncZoom(zoom);
      },
      onEditStateChange: (editing) => {
        this.formulaBar?.onGridEditStateChange(editing);
        this.mobileBar?.onEditStateChange(editing.active);
      },
      onOpenCellMenu: (evt, coord) => {
        if (!this.store || !this.grid) return;
        if (this.readOnly) {
          const menu = new Menu();
          menu.addItem((item) =>
            item
              .setTitle(t("menu.copy"))
              .setIcon("copy")
              .onClick(() => {
                void this.grid?.copySelectionToClipboard(false);
              }),
          );
          menu.addItem((item) =>
            item
              .setTitle(t("menu.copyMd"))
              .setIcon("table")
              .onClick(() => {
                void this.copySelectionAsMarkdown();
              }),
          );
          menu.showAtMouseEvent(evt);
          return;
        }
        openCellContextMenu(
          evt,
          this.store,
          this.grid,
          coord,
          () => {
            void this.copySelectionAsMarkdown();
          },
          (mode) => this.mergeSelection(mode),
        );
      },
      onOpenColMenu: (evt, col) => {
        if (!this.store || !this.grid) return;
        openColumnContextMenu(
          evt,
          this.store,
          this.grid,
          col,
          resolveEffectiveCurrency(this.plugin.settings),
          this.plugin.settings.defaultDecimals,
        );
      },
      onOpenRowMenu: (evt, row) => {
        if (!this.store) return;
        openRowContextMenu(evt, this.store, row);
      },
      onRequestFind: () => {
        this.findBar?.open();
      },
    });

    this.popovers = new PopoverManager(this.rootEl);

    this.toolbar = new SheetToolbar(
      toolbarHost,
      this.store,
      this.grid,
      this.popovers,
      {
        getDefaultCurrency: () => resolveEffectiveCurrency(this.plugin.settings),
        getDefaultDecimals: () => this.plugin.settings.defaultDecimals,
        getCustomCurrencies: () => this.plugin.settings.customCurrencies,
        getRecentColors: () => this.plugin.settings.recentColors,
        onSaveRecentColor: (hex) => {
          const next = [
            hex,
            ...this.plugin.settings.recentColors.filter(
              (c) => c.toLowerCase() !== hex.toLowerCase(),
            ),
          ].slice(0, 6);
          this.plugin.settings.recentColors = next;
          void this.plugin.saveSettings();
        },
        onMerge: (mode) => this.mergeSelection(mode),
        isLocalizedFormulas: () => this.plugin.settings.localizedFormulas,
      },
    );

    this.formulaBar = new FormulaBar(
      formulaHost,
      this.store,
      this.grid,
      () => this.plugin.settings.localizedFormulas,
    );

    this.findBar = new FindBar(findHost, this.store, this.grid, () =>
      settingsToFormatOptions(this.plugin.settings),
    );

    this.sheetTabs = new SheetTabs(
      tabsHost,
      this.app,
      this.store,
      () => settingsToFormatOptions(this.plugin.settings),
      () => ({
        rowCount: this.plugin.settings.defaultRowCount,
        colCount: this.plugin.settings.defaultColCount,
        frozenRows: this.plugin.settings.freezeFirstRow ? 1 : 0,
      }),
      () => this.readOnly,
    );

    this.mobileBar = new MobileBar(mobileHost, this.store, this.grid, {
      getDefaultCurrency: () => resolveEffectiveCurrency(this.plugin.settings),
      getDefaultDecimals: () => this.plugin.settings.defaultDecimals,
      onCopyMarkdown: () => {
        void this.copySelectionAsMarkdown();
      },
      onMerge: (mode) => this.mergeSelection(mode),
      isLocalizedFormulas: () => this.plugin.settings.localizedFormulas,
    });

    this.addChild(this.popovers);
    this.addChild(this.toolbar);
    this.addChild(this.formulaBar);
    this.addChild(this.findBar);
    this.addChild(this.grid);
    this.addChild(this.sheetTabs);
    this.addChild(this.mobileBar);
  }

  private mergeSelection(mode: MergeMode): void {
    if (!this.store) return;
    runMergeWithConfirm(this.app, this.store, mode, () => this.grid?.focus());
  }

  private teardownUI(): void {
    if (this.popovers) {
      this.removeChild(this.popovers);
      this.popovers = null;
    }
    if (this.mobileBar) {
      this.removeChild(this.mobileBar);
      this.mobileBar = null;
    }
    if (this.toolbar) {
      this.removeChild(this.toolbar);
      this.toolbar = null;
    }
    if (this.formulaBar) {
      this.removeChild(this.formulaBar);
      this.formulaBar = null;
    }
    if (this.findBar) {
      this.removeChild(this.findBar);
      this.findBar = null;
    }
    if (this.grid) {
      this.removeChild(this.grid);
      this.grid = null;
    }
    if (this.sheetTabs) {
      this.removeChild(this.sheetTabs);
      this.sheetTabs = null;
    }
  }

  private renderErrorState(
    result: Extract<ParseWorkbookResult, { ok: false }>,
  ): void {
    if (!this.rootEl) return;
    this.rootEl.empty();

    const card = this.rootEl.createDiv({ cls: "os-error-card" });
    const iconEl = card.createDiv({ cls: "os-error-icon" });
    setIcon(
      iconEl,
      result.kind === "legacy-fortunesheet" ? "file-spreadsheet" : "alert-triangle",
    );

    card.createDiv({
      cls: "os-error-title",
      text:
        result.kind === "legacy-fortunesheet"
          ? t("err.legacyTitle")
          : t("err.openTitle"),
    });
    card.createEl("p", {
      cls: "os-error-message",
      text: result.message,
    });
    card.createEl("p", {
      cls: "os-error-hint",
      text: t("err.hint"),
    });

    const actions = card.createDiv({ cls: "os-error-actions" });

    if (result.kind === "legacy-fortunesheet" && result.raw !== undefined) {
      const convertBtn = actions.createEl("button", {
        cls: "mod-cta",
        text: t("err.convert"),
      });
      this.registerDomEvent(convertBtn, "click", () => {
        void this.convertLegacyCopy(result.raw);
      });
    }

    const retryBtn = actions.createEl("button", {
      text: t("err.reload"),
    });
    this.registerDomEvent(retryBtn, "click", () => {
      void this.reloadFromDisk();
    });
  }

  private async convertLegacyCopy(raw: unknown): Promise<void> {
    if (!this.file) return;
    const converted = convertLegacyFortuneSheet(raw);
    const parentPath = this.file.parent?.path ?? "";
    const targetPath = await this.createUniqueVaultFile(
      parentPath,
      `${this.file.basename} (converted)`,
      "sheet",
      serializeWorkbook(converted),
    );
    const created = this.app.vault.getAbstractFileByPath(targetPath);
    if (created) {
      await this.app.workspace.openLinkText(targetPath, "", true);
    }
    new Notice(t("ntc.convCopy", { path: targetPath }));
  }

  private async reloadFromDisk(): Promise<void> {
    if (!this.file) return;
    const content = await this.app.vault.read(this.file);
    this.setViewData(content, true);
  }

  private scheduleSave(): void {
    this.cancelPendingSave();
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      this.flushNow();
    }, AUTOSAVE_DELAY_MS);
  }

  private cancelPendingSave(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private flushPendingSave(): void {
    this.cancelPendingSave();
    this.flushNow();
  }

  private flushNow(): void {
    if (!this.canSave || !this.store || !this.store.isDirty()) return;
    this.store.markSaved();
    this.requestSave();
  }

  private teardownStore(): void {
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }
    this.store = null;
  }
}
