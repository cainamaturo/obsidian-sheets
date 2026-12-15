import { App, Modal, Notice, Setting, TFile, normalizePath, setIcon } from "obsidian";
import { t } from "../i18n/index";
import { serializeWorkbook } from "../model/document";
import {
  convertLegacyFortuneSheet,
  type ParseWorkbookResult,
} from "../model/schema";

export interface RecoveryViewHandlers {
  registerDomClick: (el: HTMLElement, handler: () => void) => void;
  onConvertLegacy: (raw: unknown) => void;
  onReload: () => void;
}

export function renderRecoveryView(
  rootEl: HTMLElement,
  result: Extract<ParseWorkbookResult, { ok: false }>,
  handlers: RecoveryViewHandlers,
): void {
  rootEl.empty();

  const card = rootEl.createDiv({ cls: "os-error-card" });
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
    handlers.registerDomClick(convertBtn, () => {
      handlers.onConvertLegacy(result.raw);
    });
  }

  const retryBtn = actions.createEl("button", {
    text: t("err.reload"),
  });
  handlers.registerDomClick(retryBtn, () => {
    handlers.onReload();
  });
}

export async function createUniqueVaultEntry(
  app: App,
  folder: string,
  baseName: string,
  ext: string,
  content: string | Uint8Array,
): Promise<string> {
  const safeBase = baseName.replace(/[\\/:*?"<>|]/g, "-").trim() || "Export";
  const prefix = folder && folder !== "/" ? `${folder}/` : "";
  let candidate = normalizePath(`${prefix}${safeBase}.${ext}`);
  let counter = 2;
  while (app.vault.getAbstractFileByPath(candidate)) {
    candidate = normalizePath(`${prefix}${safeBase} ${counter}.${ext}`);
    counter++;
  }
  if (typeof content === "string") {
    await app.vault.create(candidate, content);
  } else {
    const copy = new Uint8Array(content.byteLength);
    copy.set(content);
    await app.vault.createBinary(candidate, copy.buffer);
  }
  return candidate;
}

export async function convertLegacySheetFile(
  app: App,
  file: TFile,
  raw: unknown,
): Promise<void> {
  const converted = convertLegacyFortuneSheet(raw);
  const parentPath = file.parent?.path ?? "";
  const targetPath = await createUniqueVaultEntry(
    app,
    parentPath,
    `${file.basename} (converted)`,
    "sheet",
    serializeWorkbook(converted),
  );
  const created = app.vault.getAbstractFileByPath(targetPath);
  if (created) {
    await app.workspace.openLinkText(targetPath, "", true);
  }
  new Notice(t("ntc.convCopy", { path: targetPath }));
}

export class ExternalChangeModal extends Modal {
  private resolved = false;

  constructor(
    app: App,
    private readonly onDecision: (choice: "keep" | "load" | "dismiss") => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(t("dlg.diskConflictTitle"));
    contentEl.createEl("p", { text: t("dlg.diskConflictMsg") });

    new Setting(contentEl)
      .addButton((btn) =>
        btn
          .setButtonText(t("dlg.keepLocal"))
          .setCta()
          .onClick(() => {
            this.resolved = true;
            this.close();
            this.onDecision("keep");
          }),
      )
      .addButton((btn) =>
        btn
          .setButtonText(t("dlg.loadDisk"))
          .setClass("mod-warning")
          .onClick(() => {
            this.resolved = true;
            this.close();
            this.onDecision("load");
          }),
      );
  }

  override onClose(): void {
    this.contentEl.empty();
    if (!this.resolved) {
      this.resolved = true;
      this.onDecision("dismiss");
    }
  }
}
