import {
  Editor,
  MarkdownFileInfo,
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  TFolder,
  WorkspaceLeaf,
  normalizePath,
} from "obsidian";
import { markdownToSheet } from "./io/markdown";
import { createEmptyWorkbook, serializeWorkbook } from "./model/document";
import {
  DEFAULT_SETTINGS,
  SheetsSettingTab,
  resolveEffectiveCurrency,
  settingsToFormatOptions,
  type SheetsSettings,
} from "./settings";
import { TemplatePickerModal } from "./ui/TemplatePickerModal";
import {
  parseSheetEmbedSrc,
  registerNativeSheetEmbed,
  SheetEmbedChild,
} from "./ui/EmbedRenderer";
import { SheetView, VIEW_TYPE_SHEET } from "./views/SheetView";

export default class SheetsPlugin extends Plugin {
  override settings: SheetsSettings = Object.assign({}, DEFAULT_SETTINGS);

  override async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(
      VIEW_TYPE_SHEET,
      (leaf: WorkspaceLeaf) => new SheetView(leaf, this),
    );

    try {
      this.registerExtensions(["sheet"], VIEW_TYPE_SHEET);
    } catch {
      new Notice(
        "The .sheet file extension is already registered by another plugin.",
      );
    }

    this.addRibbonIcon("table", "Create new spreadsheet", () => {
      void this.createNewSheet();
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((item) => {
          item
            .setTitle("New spreadsheet")
            .setIcon("table")
            .onClick(() => {
              void this.createNewSheet(file.path);
            });
        });
      }),
    );

    this.addCommand({
      id: "create-sheet",
      name: "Create new spreadsheet",
      callback: () => {
        void this.createNewSheet();
      },
    });

    this.addCommand({
      id: "create-sheet-from-template",
      name: "Create spreadsheet from template",
      callback: () => {
        new TemplatePickerModal(this.app, (tpl) => {
          const wb = tpl.build({
            currency: resolveEffectiveCurrency(this.settings),
            decimals: this.settings.defaultDecimals,
            rowCount: this.settings.defaultRowCount,
            colCount: this.settings.defaultColCount,
            freezeFirstRow: this.settings.freezeFirstRow,
          });
          void this.createSheetFromWorkbook(wb, undefined, tpl.defaultFileName);
        }).open();
      },
    });

    this.addCommand({
      id: "export-markdown",
      name: "Export active spreadsheet to Markdown",
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(SheetView);
        if (!view || !view.getStore()) return false;
        if (!checking) {
          void view.exportToMarkdownFile();
        }
        return true;
      },
    });

    this.addCommand({
      id: "export-csv",
      name: "Export active spreadsheet to CSV",
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(SheetView);
        if (!view || !view.getStore()) return false;
        if (!checking) {
          void view.exportToCsvFile();
        }
        return true;
      },
    });

    this.addCommand({
      id: "convert-markdown-table",
      name: "Convert Markdown table to spreadsheet",
      editorCheckCallback: (
        checking: boolean,
        editor: Editor,
        ctx: MarkdownView | MarkdownFileInfo,
      ) => {
        const text = editor.getSelection() || editor.getValue();
        const parsed = markdownToSheet(text, ctx.file?.basename ?? "Table");
        if (!parsed) return false;
        if (!checking) {
          void this.createSheetFromWorkbook(
            {
              version: 1,
              activeSheet: parsed.id,
              sheets: [parsed],
            },
            ctx.file?.parent?.path,
            ctx.file?.basename ?? "Table",
          );
        }
        return true;
      },
    });

    // Native embed registration for Live Preview & Reading View (![[file.sheet#Tab!A1:D10]])
    const unregisterEmbed = registerNativeSheetEmbed(this.app, () =>
      settingsToFormatOptions(this.settings),
    );
    if (unregisterEmbed) {
      this.register(unregisterEmbed);
    } else {
      // Fallback Reading View post-processor if embedRegistry is unavailable
      this.registerMarkdownPostProcessor((element, context) => {
        const embeds = element.querySelectorAll(".internal-embed");
        embeds.forEach((embed) => {
          const src = embed.getAttribute("src");
          if (!src) return;
          const target = parseSheetEmbedSrc(src);
          if (!target) return;
          const file = this.app.metadataCache.getFirstLinkpathDest(
            target.filePath,
            context.sourcePath,
          );
          if (!(file instanceof TFile)) return;
          embed.empty();
          embed.addClass("os-sheet-embed");
          const container = embed.createDiv({ cls: "os-sheet-embed-body" });
          context.addChild(
            new SheetEmbedChild(container, this.app, file, target, () =>
              settingsToFormatOptions(this.settings),
            ),
          );
        });
      });
    }

    this.addSettingTab(new SheetsSettingTab(this.app, this));
  }

  override onunload(): void {
    // Obsidian automatically cleans up registered views, events, and extensions.
  }

  async loadSettings(): Promise<void> {
    const raw: unknown = await this.loadData();
    const saved =
      typeof raw === "object" && raw !== null
        ? (raw as Partial<SheetsSettings>)
        : {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof SheetView) {
        leaf.view.onSettingsChanged();
      }
    });
  }

  async createNewSheet(folderPath?: string): Promise<void> {
    const wb = createEmptyWorkbook({
      sheetName: "Sheet 1",
      rowCount: this.settings.defaultRowCount,
      colCount: this.settings.defaultColCount,
      frozenRows: this.settings.freezeFirstRow ? 1 : 0,
    });
    await this.createSheetFromWorkbook(wb, folderPath, "Untitled");
  }

  async createSheetFromWorkbook(
    workbook: ReturnType<typeof createEmptyWorkbook>,
    folderPath?: string,
    baseName = "Untitled",
  ): Promise<void> {
    const targetFolder = (folderPath ?? this.settings.defaultFolder).trim();
    if (targetFolder && targetFolder !== "/") {
      const normalizedFolder = normalizePath(targetFolder);
      if (!this.app.vault.getAbstractFileByPath(normalizedFolder)) {
        await this.app.vault.createFolder(normalizedFolder);
      }
    }

    const prefix =
      targetFolder && targetFolder !== "/"
        ? `${normalizePath(targetFolder)}/`
        : "";
    const safeBase = baseName.replace(/[\\/:*?"<>|]/g, "-").trim() || "Untitled";
    let filePath = normalizePath(`${prefix}${safeBase}.sheet`);
    let counter = 2;
    while (this.app.vault.getAbstractFileByPath(filePath)) {
      filePath = normalizePath(`${prefix}${safeBase} ${counter}.sheet`);
      counter++;
    }

    const file = await this.app.vault.create(filePath, serializeWorkbook(workbook));
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);
  }
}
