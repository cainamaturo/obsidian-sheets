import { App, Modal, Setting } from "obsidian";
import { t } from "../i18n/index";
import {
  detectImportFormat,
  importSpreadsheetFile,
  type ImportDelimiter,
  type ImportFormat,
  type ImportResult,
} from "../io/importers";
import { coordToAddress } from "../model/address";
import { getSheetUsedBounds } from "../model/document";
import type { SheetData } from "../model/types";

export type ImportDestination = "tabs" | "new-file";

export interface ImportModalOptions {
  allowTabsDestination: boolean;
  defaultDecimalSep?: "." | ",";
  onConfirm: (result: {
    baseName: string;
    sheets: SheetData[];
    destination: ImportDestination;
  }) => void;
}

const ACCEPT_EXTENSIONS =
  ".csv,.tsv,.txt,.xlsx,.ods,.odt,.md,.markdown,.html,.htm,.json,.sheet,text/csv,text/tab-separated-values,text/markdown,text/html,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet,application/vnd.oasis.opendocument.text";

const FORMAT_LABELS: Record<ImportFormat, string> = {
  csv: "CSV",
  tsv: "TSV",
  txt: "Text",
  xlsx: "Excel (.xlsx)",
  ods: "OpenDocument (.ods)",
  odt: "OpenDocument Text (.odt)",
  md: "Markdown (.md)",
  html: "HTML",
  json: "JSON",
  sheet: "Sheets (.sheet)",
};

export class ImportSpreadsheetModal extends Modal {
  private fileName = "";
  private fileBytes: Uint8Array | null = null;
  private format: ImportFormat = "csv";
  private delimiter: ImportDelimiter = "auto";
  private decimalSep: "auto" | "." | "," = "auto";
  private boldHeader = true;
  private freezeFirstRow = false;
  private importFormulas = true;
  private selectedSheetIndex = -1; // -1 = all
  private destination: ImportDestination;

  private lastFullResult: ImportResult | null = null;
  private dynamicEl!: HTMLElement;
  private previewEl!: HTMLElement;
  private fileSetting!: Setting;
  private importBtn!: HTMLButtonElement;

  constructor(
    app: App,
    private readonly opts: ImportModalOptions,
  ) {
    super(app);
    this.destination = opts.allowTabsDestination ? "tabs" : "new-file";
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("os-import-modal");

    this.setTitle(t("imp.title"));
    contentEl.createEl("p", {
      cls: "os-import-subtitle",
      text: t("imp.formats"),
    });

    const hiddenInput = contentEl.createEl("input", {
      type: "file",
      cls: "os-hidden",
      attr: { accept: ACCEPT_EXTENSIONS },
    });
    hiddenInput.addEventListener("change", () => {
      const file = hiddenInput.files?.[0];
      if (!file) return;
      void file.arrayBuffer().then((buf) => {
        this.fileName = file.name;
        this.fileBytes = new Uint8Array(buf);
        this.format = detectImportFormat(file.name);
        this.delimiter = "auto";
        this.decimalSep = "auto";
        this.selectedSheetIndex = -1;
        this.boldHeader = this.format !== "xlsx" && this.format !== "ods" && this.format !== "sheet";
        this.reparseAndRender();
      });
    });

    this.fileSetting = new Setting(contentEl)
      .setName(t("imp.file"))
      .setDesc(t("imp.noFile"))
      .addButton((btn) =>
        btn
          .setButtonText(t("imp.choose"))
          .setCta()
          .onClick(() => {
            hiddenInput.value = "";
            hiddenInput.click();
          }),
      );

    this.dynamicEl = contentEl.createDiv({ cls: "os-import-options" });
    this.previewEl = contentEl.createDiv({ cls: "os-import-preview" });

    const footer = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = footer.createEl("button", {
      text: t("menu.cancel"),
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    this.importBtn = footer.createEl("button", {
      cls: "mod-cta",
      text: t("imp.import"),
      attr: { type: "button", disabled: "true" },
    });
    this.importBtn.addEventListener("click", () => this.confirmImport());
  }

  override onClose(): void {
    this.contentEl.empty();
  }

  private getEffectiveDecimalSep(): "." | "," | undefined {
    if (this.decimalSep === "." || this.decimalSep === ",") return this.decimalSep;
    return this.opts.defaultDecimalSep;
  }

  private reparseAndRender(): void {
    if (!this.fileBytes) return;

    // Parse full workbook/tables first so sheet selector knows all available sheets
    this.lastFullResult = importSpreadsheetFile(this.fileName, this.fileBytes, {
      format: this.format,
      delimiter: this.delimiter,
      decimalSep: this.getEffectiveDecimalSep(),
      boldHeader: this.boldHeader,
      freezeFirstRow: this.freezeFirstRow,
      importFormulas: this.importFormulas,
    });

    const totalSheets = this.lastFullResult.sheets.length;
    if (this.selectedSheetIndex >= totalSheets) {
      this.selectedSheetIndex = -1;
    }

    const fmtLabel = FORMAT_LABELS[this.format];
    this.fileSetting.setDesc(
      totalSheets > 0
        ? `${this.fileName} · ${fmtLabel} · ${totalSheets}`
        : `${this.fileName} · ${fmtLabel}`,
    );

    this.renderDynamicOptions(totalSheets);
    this.renderPreview();
    this.importBtn.disabled = totalSheets === 0;
  }

  private renderDynamicOptions(totalSheets: number): void {
    this.dynamicEl.empty();
    if (!this.fileBytes) return;

    const isDelimited =
      this.format === "csv" || this.format === "tsv" || this.format === "txt";
    const supportsFormulas = this.format === "xlsx" || this.format === "ods";
    const supportsDecimal =
      isDelimited || this.format === "html" || this.format === "odt";

    if (isDelimited) {
      new Setting(this.dynamicEl).setName(t("imp.delim")).addDropdown((dd) =>
        dd
          .addOptions({
            auto: t("fmt.auto"),
            ",": t("set.csv.comma"),
            ";": t("set.csv.semi"),
            "\t": t("imp.tab"),
            "|": t("imp.pipe"),
          })
          .setValue(this.delimiter)
          .onChange((val) => {
            this.delimiter = val as ImportDelimiter;
            this.reparseAndRender();
          }),
      );
    }

    if (supportsDecimal) {
      new Setting(this.dynamicEl).setName(t("set.cc.decSep")).addDropdown((dd) =>
        dd
          .addOptions({
            auto: t("fmt.auto"),
            ".": t("set.cc.dot"),
            ",": t("set.cc.comma"),
          })
          .setValue(this.decimalSep)
          .onChange((val) => {
            this.decimalSep = val as "auto" | "." | ",";
            this.reparseAndRender();
          }),
      );
    }

    if (totalSheets > 1 && this.lastFullResult) {
      const sheetOpts: Record<string, string> = {
        "-1": t("imp.allSheets", { count: totalSheets }),
      };
      this.lastFullResult.sheets.forEach((s, idx) => {
        sheetOpts[String(idx)] = s.name;
      });
      new Setting(this.dynamicEl).setName(t("imp.sheets")).addDropdown((dd) =>
        dd
          .addOptions(sheetOpts)
          .setValue(String(this.selectedSheetIndex))
          .onChange((val) => {
            this.selectedSheetIndex = Number.parseInt(val, 10);
            this.renderPreview();
          }),
      );
    }

    if (supportsFormulas) {
      new Setting(this.dynamicEl).setName(t("imp.formulas")).addToggle((tg) =>
        tg.setValue(this.importFormulas).onChange((val) => {
          this.importFormulas = val;
          this.reparseAndRender();
        }),
      );
    }

    if (this.format !== "sheet") {
      new Setting(this.dynamicEl).setName(t("imp.boldHdr")).addToggle((tg) =>
        tg.setValue(this.boldHeader).onChange((val) => {
          this.boldHeader = val;
          this.reparseAndRender();
        }),
      );
      new Setting(this.dynamicEl).setName(t("menu.freezeFirst")).addToggle((tg) =>
        tg.setValue(this.freezeFirstRow).onChange((val) => {
          this.freezeFirstRow = val;
          this.reparseAndRender();
        }),
      );
    }

    if (this.opts.allowTabsDestination) {
      new Setting(this.dynamicEl).setName(t("imp.dest")).addDropdown((dd) =>
        dd
          .addOptions({
            tabs: t("imp.destTabs"),
            "new-file": t("imp.destFile"),
          })
          .setValue(this.destination)
          .onChange((val) => {
            this.destination = val as ImportDestination;
          }),
      );
    }
  }

  private getSelectedSheets(): SheetData[] {
    if (!this.lastFullResult) return [];
    if (this.selectedSheetIndex >= 0) {
      const single = this.lastFullResult.sheets[this.selectedSheetIndex];
      return single ? [single] : [];
    }
    return this.lastFullResult.sheets;
  }

  private renderPreview(): void {
    this.previewEl.empty();
    const sheets = this.getSelectedSheets();
    if (sheets.length === 0) {
      this.previewEl.createDiv({
        cls: "os-import-empty",
        text: t("imp.empty"),
      });
      return;
    }

    const sheet = sheets[0]!;
    const bounds = getSheetUsedBounds(sheet);
    const maxR = Math.min(4, Math.max(0, bounds.maxRow));
    const maxC = Math.min(5, Math.max(0, bounds.maxCol));

    const wrap = this.previewEl.createDiv({ cls: "os-import-table-wrap" });
    const table = wrap.createEl("table", { cls: "os-import-table" });
    const tbody = table.createEl("tbody");

    for (let r = 0; r <= maxR; r++) {
      const tr = tbody.createEl("tr");
      for (let c = 0; c <= maxC; c++) {
        const cell = sheet.cells[coordToAddress(r, c)];
        const text =
          cell?.f !== undefined
            ? cell.f
            : cell?.v !== undefined
              ? String(cell.v)
              : "";
        const tag = r === 0 && cell?.s?.bold ? "th" : "td";
        tr.createEl(tag, { text });
      }
    }
  }

  private confirmImport(): void {
    const sheets = this.getSelectedSheets();
    if (sheets.length === 0) return;
    const baseName = this.fileName.replace(/\.[^.]+$/, "").trim() || "Imported";
    this.close();
    this.opts.onConfirm({
      baseName,
      sheets,
      destination: this.destination,
    });
  }
}
