import {
  Notice,
  TextFileView,
  WorkspaceLeaf,
  normalizePath,
  setIcon,
} from "obsidian";
import { sheetToCsv, type CsvDelimiter } from "../io/csv";
import { sheetToMarkdown } from "../io/markdown";
import type SheetsPlugin from "../main";
import { serializeWorkbook } from "../model/document";
import {
  convertLegacyFortuneSheet,
  parseWorkbookJson,
  type ParseWorkbookResult,
} from "../model/schema";
import { settingsToFormatOptions } from "../settings";
import { WorkbookStore } from "../state/store";
import { VirtualGrid } from "../ui/VirtualGrid";

export const VIEW_TYPE_SHEET = "sheets-view";

const AUTOSAVE_DELAY_MS = 1000;

export class SheetView extends TextFileView {
  private store: WorkbookStore | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private grid: VirtualGrid | null = null;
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
    this.rootEl.toggleClass("os-no-gridlines", !s.showGridlines);
    this.rootEl.toggleClass("os-striped", s.stripedRows);
    this.rootEl.toggleClass("os-compact", s.rowDensity === "compact");
    this.rootEl.toggleClass("os-hide-formula-bar", !s.showFormulaBar);
  }

  private mountUI(): void {
    if (!this.rootEl || !this.store) return;
    this.rootEl.empty();
    this.applyDisplayClasses();

    const gridHost = this.rootEl.createDiv({ cls: "os-grid-host" });
    this.grid = new VirtualGrid(gridHost, this.app, this.store, {
      getFormatOptions: () => settingsToFormatOptions(this.plugin.settings),
      getSourcePath: () => this.file?.path ?? "",
      getRowBaseHeight: () =>
        this.plugin.settings.rowDensity === "compact" ? 26 : 32,
    });
    this.addChild(this.grid);
  }

  private teardownUI(): void {
    if (this.grid) {
      this.removeChild(this.grid);
      this.grid = null;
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
