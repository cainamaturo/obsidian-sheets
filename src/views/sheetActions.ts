import { App, Notice, Platform, TFile, normalizePath } from "obsidian";
import { t, type TranslationKey } from "../i18n/index";
import { getLocaleMeta } from "../i18n/localeMeta";
import { sheetToCsv } from "../io/csv";
import {
  sheetToHtml,
  sheetToJson,
  sheetToPdf,
  sheetToPlainText,
  sheetToTsv,
  workbookToOds,
  workbookToXlsx,
} from "../io/exporters";
import { sheetToMarkdown } from "../io/markdown";
import type SheetsPlugin from "../main";
import { getSheetUsedBounds } from "../model/document";
import {
  resolveEffectiveCsvDelimiter,
  resolveEffectiveLocale,
  settingsToFormatOptions,
  type SheetsSettings,
} from "../settings";
import type { WorkbookStore } from "../state/store";
import {
  EXPORT_MIME,
  ExportSheetModal,
  saveBlobToDevice,
  type ExportFormat,
  type ExportSaveResult,
} from "../ui/ExportSheetModal";
import { ImportSpreadsheetModal } from "../ui/ImportSpreadsheetModal";
import type { PopoverManager } from "../ui/Popover";
import { createUniqueVaultEntry } from "./recoveryView";

const EXPORT_LABEL_KEYS: Record<ExportFormat, TranslationKey> = {
  csv: "exp.csv",
  tsv: "exp.tsv",
  md: "exp.md",
  json: "exp.json",
  txt: "exp.txt",
  html: "exp.html",
  xlsx: "exp.xlsx",
  ods: "exp.ods",
  pdf: "exp.pdf",
};

export async function copySelectionAsMarkdownAction(
  store: WorkbookStore,
  rootEl: HTMLElement,
  settings: SheetsSettings,
): Promise<void> {
  const sheet = store.getActiveSheet();
  const sel = store.getSelection();
  const isMulti = sel.start.row !== sel.end.row || sel.start.col !== sel.end.col;
  const md = sheetToMarkdown(
    sheet,
    (r, c) => store.getEvaluatedValue(r, c, sheet),
    settingsToFormatOptions(settings),
    isMulti ? { range: sel } : undefined,
  );
  if (!md.trim()) {
    new Notice(t("ntc.emptySel"));
    return;
  }
  try {
    await rootEl.win.navigator.clipboard.writeText(md);
    new Notice(t("ntc.copiedMd"));
  } catch {
    new Notice(t("ntc.clipErr"));
  }
}

export async function printActiveSheetAction(
  store: WorkbookStore,
  rootEl: HTMLElement,
  fileBasename: string | undefined,
  settings: SheetsSettings,
): Promise<void> {
  const wb = store.getWorkbook();
  const sheet = store.getActiveSheet();
  const { maxRow } = getSheetUsedBounds(sheet);
  if (maxRow < 0) {
    new Notice(t("ntc.emptySheet"));
    return;
  }

  const fmtOpts = settingsToFormatOptions(settings);
  const getVal = (s: typeof sheet, r: number, c: number) =>
    store.getEvaluatedValue(r, c, s);
  const baseTitle = `${fileBasename ?? sheet.name}${wb.sheets.length > 1 ? ` - ${sheet.name}` : ""}`;

  if (Platform.isMobile) {
    const pdfBytes = sheetToPdf(sheet, getVal, fmtOpts, baseTitle);
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const safeBase = baseTitle.replace(/[\\/:*?"<>|]/g, "-").trim() || "Sheet";
    const fileName = `${safeBase}.pdf`;
    const result = await saveBlobToDevice(
      rootEl.win,
      rootEl.doc,
      fileName,
      new Blob([copy], { type: EXPORT_MIME.pdf }),
      "pdf",
      t("exp.pdf"),
    );
    if (result === "saved") {
      new Notice(t("ntc.expTo", { path: fileName }));
    }
    return;
  }

  const html = sheetToHtml(sheet, getVal, fmtOpts, baseTitle);
  const doc = rootEl.doc;
  const url = URL.createObjectURL(new Blob([html], { type: EXPORT_MIME.html }));
  const frame = doc.body.createEl("iframe", {
    cls: "os-print-frame",
    attr: { "aria-hidden": "true" },
  });

  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    frame.remove();
    URL.revokeObjectURL(url);
  };

  frame.addEventListener(
    "load",
    () => {
      const fWin = frame.contentWindow;
      if (!fWin) {
        cleanup();
        return;
      }
      fWin.addEventListener("afterprint", cleanup, { once: true });
      window.setTimeout(cleanup, 60_000);
      fWin.focus();
      fWin.print();
    },
    { once: true },
  );
  frame.src = url;
}

export function exportSheetToFormatAction(
  app: App,
  store: WorkbookStore,
  file: TFile,
  rootEl: HTMLElement | null,
  settings: SheetsSettings,
  format: ExportFormat,
): void {
  const wb = store.getWorkbook();
  const sheet = store.getActiveSheet();
  const fmtOpts = settingsToFormatOptions(settings);
  const getVal = (s: typeof sheet, r: number, c: number) =>
    store.getEvaluatedValue(r, c, s);
  const parentPath = file.parent?.path ?? "";
  const isMultiSheetFormat = format === "xlsx" || format === "ods";
  const defaultName = isMultiSheetFormat
    ? file.basename
    : `${file.basename}${wb.sheets.length > 1 ? ` - ${sheet.name}` : ""}`;

  let payload: string | Uint8Array;
  if (format === "md") {
    payload = sheetToMarkdown(
      sheet,
      (r, c) => store.getEvaluatedValue(r, c, sheet),
      fmtOpts,
      { includeFormulaNotes: true },
    );
    if (!payload.trim()) {
      new Notice(t("ntc.emptySheet"));
      return;
    }
  } else if (format === "csv") {
    const delimiter = resolveEffectiveCsvDelimiter(settings);
    payload = sheetToCsv(
      sheet,
      (r, c) => store.getEvaluatedValue(r, c, sheet),
      fmtOpts,
      { delimiter },
    );
    if (!payload.trim()) {
      new Notice(t("ntc.emptySheet"));
      return;
    }
  } else if (format === "xlsx") {
    payload = workbookToXlsx(wb, getVal);
  } else if (format === "ods") {
    payload = workbookToOds(wb, getVal, fmtOpts);
  } else if (format === "pdf") {
    payload = sheetToPdf(sheet, getVal, fmtOpts, defaultName);
  } else if (format === "tsv") {
    payload = sheetToTsv(sheet, getVal, fmtOpts);
  } else if (format === "json") {
    payload = sheetToJson(sheet, getVal, fmtOpts);
  } else if (format === "txt") {
    payload = sheetToPlainText(sheet, getVal, fmtOpts);
  } else {
    payload = sheetToHtml(sheet, getVal, fmtOpts, defaultName);
  }

  new ExportSheetModal(app, {
    format,
    formatLabel: t(EXPORT_LABEL_KEYS[format]),
    defaultName,
    defaultFolder: parentPath,
    onConfirm: (res) => {
      void saveExportPayload(app, rootEl, format, payload, res);
    },
  }).open();
}

async function saveExportPayload(
  app: App,
  rootEl: HTMLElement | null,
  format: ExportFormat,
  payload: string | Uint8Array,
  res: ExportSaveResult,
): Promise<void> {
  if (!rootEl) return;
  const safeBase = res.fileName.replace(/[\\/:*?"<>|]/g, "-").trim() || "Export";

  if (res.destination === "device") {
    const fileName = `${safeBase}.${format}`;
    let blob: Blob;
    if (typeof payload === "string") {
      blob = new Blob([payload], { type: EXPORT_MIME[format] });
    } else {
      const copy = new Uint8Array(payload.byteLength);
      copy.set(payload);
      blob = new Blob([copy], { type: EXPORT_MIME[format] });
    }
    const outcome = await saveBlobToDevice(
      rootEl.win,
      rootEl.doc,
      fileName,
      blob,
      format,
      t(EXPORT_LABEL_KEYS[format]),
    );
    if (outcome === "saved") {
      new Notice(t("ntc.expTo", { path: fileName }));
    }
    return;
  }

  const folder = res.folder ? normalizePath(res.folder) : "";
  if (folder && folder !== "/" && !app.vault.getAbstractFileByPath(folder)) {
    await app.vault.createFolder(folder);
  }

  const targetPath = await createUniqueVaultEntry(
    app,
    folder,
    safeBase,
    format,
    payload,
  );

  if (format === "md") {
    new Notice(t("ntc.expMd", { path: targetPath }));
  } else if (format === "csv") {
    new Notice(t("ntc.expCsv", { path: targetPath }));
  } else {
    new Notice(t("ntc.expTo", { path: targetPath }));
  }
}

export function toggleExportPopoverAction(
  popovers: PopoverManager,
  anchorEl: HTMLElement,
  onExportFormat: (format: ExportFormat) => void,
  onCopyMarkdown: () => void,
): void {
  popovers.toggle(
    "export-menu",
    anchorEl,
    (panel, close) => {
      const entries: ExportFormat[] = [
        "csv",
        "tsv",
        "md",
        "json",
        "txt",
        "html",
        "xlsx",
        "ods",
        "pdf",
      ];

      for (const ext of entries) {
        const btn = panel.createEl("button", {
          cls: "os-pop-item",
          text: t(EXPORT_LABEL_KEYS[ext]),
          attr: { type: "button", role: "menuitem" },
        });
        btn.addEventListener("click", () => {
          close();
          onExportFormat(ext);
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
        onCopyMarkdown();
      });
    },
    { role: "menu", alignEnd: true, label: t("exp.title") },
  );
}

export function openSheetImportModalAction(
  app: App,
  plugin: SheetsPlugin,
  file: TFile | null,
  getStore: () => WorkbookStore | null,
): void {
  if (!getStore()) return;
  const defaultDec = getLocaleMeta(
    resolveEffectiveLocale(plugin.settings),
  ).decimalSep;

  new ImportSpreadsheetModal(app, {
    allowTabsDestination: true,
    defaultDecimalSep: defaultDec,
    onConfirm: ({ baseName, sheets, destination }) => {
      if (sheets.length === 0) return;
      if (destination === "new-file") {
        void plugin.createSheetFromWorkbook(
          {
            version: 1,
            activeSheet: sheets[0]?.id,
            sheets,
          },
          file?.parent?.path,
          baseName,
        );
        return;
      }
      const store = getStore();
      if (!store) return;
      const added = store.appendSheets(sheets);
      if (added.length === 0) return;
      new Notice(
        added.length === 1
          ? t("ntc.impTab", { name: added[0]!.name })
          : t("ntc.impSheets", { count: added.length }),
      );
    },
  }).open();
}
