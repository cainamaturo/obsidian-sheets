import {
  AbstractInputSuggest,
  App,
  Modal,
  Platform,
  Setting,
  TFolder,
} from "obsidian";
import { t } from "../i18n/index";

export type ExportFormat =
  | "csv"
  | "tsv"
  | "md"
  | "json"
  | "txt"
  | "html"
  | "xlsx"
  | "ods"
  | "pdf";

export type ExportDestination = "vault" | "device";

export interface ExportSaveResult {
  destination: ExportDestination;
  fileName: string;
  folder: string;
}

export interface ExportModalOptions {
  format: ExportFormat;
  formatLabel: string;
  defaultName: string;
  defaultFolder: string;
  onConfirm: (result: ExportSaveResult) => void;
}

export const EXPORT_MIME: Record<ExportFormat, string> = {
  csv: "text/csv;charset=utf-8",
  tsv: "text/tab-separated-values;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  json: "application/json;charset=utf-8",
  txt: "text/plain;charset=utf-8",
  html: "text/html;charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  pdf: "application/pdf",
};

interface SavePickerWritable {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}

interface SavePickerHandle {
  createWritable(): Promise<SavePickerWritable>;
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (opts: {
    suggestedName: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<SavePickerHandle>;
}

class VaultFolderSuggest extends AbstractInputSuggest<TFolder> {
  private readonly textInputEl: HTMLInputElement;

  constructor(app: App, inputEl: HTMLInputElement) {
    super(app, inputEl);
    this.textInputEl = inputEl;
  }

  override getSuggestions(query: string): TFolder[] {
    const q = query.trim().toLowerCase();
    const out: TFolder[] = [];
    for (const af of this.app.vault.getAllLoadedFiles()) {
      if (af instanceof TFolder && af.path.toLowerCase().includes(q)) {
        out.push(af);
      }
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  override renderSuggestion(folder: TFolder, el: HTMLElement): void {
    el.setText(folder.path || "/");
  }

  override selectSuggestion(folder: TFolder): void {
    const value = folder.path === "/" ? "" : folder.path;
    this.textInputEl.value = value;
    this.textInputEl.trigger("input");
    this.close();
  }
}

export class ExportSheetModal extends Modal {
  private destination: ExportDestination = "vault";
  private fileName: string;
  private folder: string;

  constructor(
    app: App,
    private readonly opts: ExportModalOptions,
  ) {
    super(app);
    this.fileName = opts.defaultName;
    this.folder = opts.defaultFolder === "/" ? "" : opts.defaultFolder;
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("os-export-modal");

    this.setTitle(t("exp.title"));
    contentEl.createEl("p", {
      cls: "os-import-subtitle",
      text: this.opts.formatLabel,
    });

    let folderSetting!: Setting;

    new Setting(contentEl).setName(t("exp.dest")).addDropdown((dd) =>
      dd
        .addOptions({
          vault: t("exp.destVault"),
          device: t("exp.destDevice"),
        })
        .setValue(this.destination)
        .onChange((val) => {
          this.destination = val as ExportDestination;
          folderSetting.settingEl.toggleClass(
            "os-hidden",
            this.destination !== "vault",
          );
        }),
    );

    new Setting(contentEl)
      .setName(t("exp.fileName"))
      .setDesc(`.${this.opts.format}`)
      .addText((text) => {
        text.setValue(this.fileName).onChange((v) => {
          this.fileName = v;
        });
        text.inputEl.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter") {
            evt.preventDefault();
            this.submit();
          }
        });
        window.setTimeout(() => {
          text.inputEl.focus();
          text.inputEl.select();
        }, 10);
      });

    folderSetting = new Setting(contentEl)
      .setName(t("exp.folder"))
      .addText((text) => {
        text
          .setPlaceholder(t("set.dir.ph"))
          .setValue(this.folder)
          .onChange((v) => {
            this.folder = v;
          });
        new VaultFolderSuggest(this.app, text.inputEl);
        text.inputEl.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter") {
            evt.preventDefault();
            this.submit();
          }
        });
      });

    const footer = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = footer.createEl("button", {
      text: t("menu.cancel"),
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const exportBtn = footer.createEl("button", {
      cls: "mod-cta",
      text: t("exp.confirm"),
      attr: { type: "button" },
    });
    exportBtn.addEventListener("click", () => this.submit());
  }

  override onClose(): void {
    this.contentEl.empty();
  }

  private submit(): void {
    const cleanName =
      this.fileName.trim().replace(new RegExp(`\\.${this.opts.format}$`, "i"), "") ||
      this.opts.defaultName;
    const cleanFolder = this.folder.trim().replace(/^\/+|\/+$/g, "");
    this.close();
    this.opts.onConfirm({
      destination: this.destination,
      fileName: cleanName,
      folder: cleanFolder,
    });
  }
}

export async function saveBlobToDevice(
  win: Window,
  doc: Document,
  fileName: string,
  blob: Blob,
  format: ExportFormat,
  formatLabel: string,
): Promise<"saved" | "cancelled"> {
  const baseMime = (EXPORT_MIME[format] || "application/octet-stream").split(";")[0]!;

  // 1. Desktop File System Access API (native OS Save As dialog)
  const pickerWin = win as SavePickerWindow;
  if (typeof pickerWin.showSaveFilePicker === "function") {
    try {
      const handle = await pickerWin.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: formatLabel, accept: { [baseMime]: [`.${format}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return "saved";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall through to share / download fallback when picker is blocked
    }
  }

  // 2. Mobile native Share sheet (Save to Files / Drive / Print)
  if (Platform.isMobile && typeof win.navigator.share === "function") {
    try {
      const file = new File([blob], fileName, { type: baseMime });
      if (
        typeof win.navigator.canShare === "function" &&
        win.navigator.canShare({ files: [file] })
      ) {
        await win.navigator.share({ files: [file], title: fileName });
        return "saved";
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return "cancelled";
      }
    }
  }

  // 3. Universal browser download fallback
  const url = URL.createObjectURL(blob);
  const link = doc.body.createEl("a", {
    cls: "os-hidden",
    attr: { href: url, download: fileName },
  });
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "saved";
}
