import {
  Notice,
  TextFileView,
  WorkspaceLeaf,
  normalizePath,
  setIcon,
} from "obsidian";
import { csvToSheet, sheetToCsv, type CsvDelimiter } from "../io/csv";
import { sheetToMarkdown } from "../io/markdown";
import type SheetsPlugin from "../main";
import { serializeWorkbook, uniqueSheetName } from "../model/document";
import {
  convertLegacyFortuneSheet,
  parseWorkbookJson,
  type ParseWorkbookResult,
} from "../model/schema";
import {
  resolveEffectiveCurrency,
  settingsToFormatOptions,
} from "../settings";
import { WorkbookStore } from "../state/store";
import { FindBar } from "../ui/FindBar";
import { FormulaBar } from "../ui/FormulaBar";
import {
  openCellContextMenu,
  openColumnContextMenu,
  openRowContextMenu,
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
    this.store = new WorkbookStore(parsed.workbook);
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
    this.contentEl.empty();
    this.contentEl.addClass("os-view-content");
    this.rootEl = this.contentEl.createDiv({ cls: "os-sheet-root" });
    this.applyDisplayClasses();

    this.addAction("file-text", "Export to Markdown", () => {
      void this.exportToMarkdownFile();
    });
    this.addAction("download", "Export to CSV", () => {
      void this.exportToCsvFile();
    });

    await Promise.resolve();
  }

  override async onClose(): Promise<void> {
    this.flushPendingSave();
    this.teardownUI();
    this.teardownStore();
    this.contentEl.empty();
    this.rootEl = null;
    await Promise.resolve();
  }

  onSettingsChanged(): void {
    this.applyDisplayClasses();
    this.grid?.refreshAll();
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
      new Notice("Selection is empty.");
      return;
    }
    try {
      await this.rootEl.win.navigator.clipboard.writeText(md);
      new Notice("Copied Markdown table to clipboard.");
    } catch {
      new Notice("Unable to write to clipboard.");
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
      new Notice("Active sheet is empty.");
      return;
    }

    const parentPath = this.file.parent?.path ?? "";
    const base = `${this.file.basename}${this.store.getWorkbook().sheets.length > 1 ? ` - ${sheet.name}` : ""}`;
    const targetPath = await this.createUniqueVaultFile(parentPath, base, "md", md);
    new Notice(`Exported Markdown table to ${targetPath}.`);
  }

  async exportToCsvFile(): Promise<void> {
    if (!this.store || !this.file) return;
    const sheet = this.store.getActiveSheet();
    const delimiter: CsvDelimiter =
      this.plugin.settings.csvDelimiter === ";" ? ";" : ",";
    const csv = sheetToCsv(
      sheet,
      (r, c) => this.store!.getEvaluatedValue(r, c, sheet),
      settingsToFormatOptions(this.plugin.settings),
      { delimiter },
    );
    if (!csv.trim()) {
      new Notice("Active sheet is empty.");
      return;
    }

    const parentPath = this.file.parent?.path ?? "";
    const base = `${this.file.basename}${this.store.getWorkbook().sheets.length > 1 ? ` - ${sheet.name}` : ""}`;
    const targetPath = await this.createUniqueVaultFile(parentPath, base, "csv", csv);
    new Notice(`Exported CSV to ${targetPath}.`);
  }

  importCsvIntoNewTab(): void {
    if (!this.store || !this.rootEl) return;
    const input = this.rootEl.doc.createElement("input");
    input.type = "file";
    input.accept = ".csv,text/csv";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file || !this.store) return;
      void file.text().then((text) => {
        if (!this.store) return;
        const baseName = file.name.replace(/\.csv$/i, "") || "Imported";
        const wb = this.store.getWorkbook();
        const imported = csvToSheet(
          text,
          uniqueSheetName(wb, baseName),
          { boldHeader: true },
        );
        const nextWb = structuredClone(wb);
        nextWb.sheets.push(imported);
        nextWb.activeSheet = imported.id;
        this.store.replaceWorkbook(nextWb);
        this.scheduleSave();
        new Notice(`Imported "${imported.name}".`);
      });
    });
    input.click();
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
      onEditStateChange: (editing) => {
        this.formulaBar?.onGridEditStateChange(editing);
        this.mobileBar?.onEditStateChange(editing.active);
      },
      onOpenCellMenu: (evt, coord) => {
        if (!this.store || !this.grid) return;
        openCellContextMenu(evt, this.store, this.grid, coord, () => {
          void this.copySelectionAsMarkdown();
        });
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
        onToggleFind: () => this.findBar?.toggle(),
        onCopyMarkdown: () => {
          void this.copySelectionAsMarkdown();
        },
        onExportMarkdown: () => {
          void this.exportToMarkdownFile();
        },
        onExportCsv: () => {
          void this.exportToCsvFile();
        },
        onImportCsv: () => {
          this.importCsvIntoNewTab();
        },
      },
    );

    this.formulaBar = new FormulaBar(formulaHost, this.store, this.grid);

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
    );

    this.mobileBar = new MobileBar(mobileHost, this.store, this.grid, {
      getDefaultCurrency: () => resolveEffectiveCurrency(this.plugin.settings),
      getDefaultDecimals: () => this.plugin.settings.defaultDecimals,
      onCopyMarkdown: () => {
        void this.copySelectionAsMarkdown();
      },
    });

    this.addChild(this.popovers);
    this.addChild(this.toolbar);
    this.addChild(this.formulaBar);
    this.addChild(this.findBar);
    this.addChild(this.grid);
    this.addChild(this.sheetTabs);
    this.addChild(this.mobileBar);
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
          ? "Legacy spreadsheet format detected"
          : "Unable to open spreadsheet",
    });
    card.createEl("p", {
      cls: "os-error-message",
      text: result.message,
    });
    card.createEl("p", {
      cls: "os-error-hint",
      text: "Auto-save is paused so your original file is not modified.",
    });

    const actions = card.createDiv({ cls: "os-error-actions" });

    if (result.kind === "legacy-fortunesheet" && result.raw !== undefined) {
      const convertBtn = actions.createEl("button", {
        cls: "mod-cta",
        text: "Convert copy to new format",
      });
      this.registerDomEvent(convertBtn, "click", () => {
        void this.convertLegacyCopy(result.raw);
      });
    }

    const retryBtn = actions.createEl("button", {
      text: "Reload file",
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
    new Notice(`Created converted copy at ${targetPath}.`);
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
