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
import {
  setActiveLocale,
  setCustomLocaleOverrides,
  t,
} from "./i18n/index";
import { getLocaleMeta } from "./i18n/localeMeta";
import { markdownToSheet } from "./io/markdown";
import { createEmptyWorkbook, serializeWorkbook } from "./model/document";
import {
  DEFAULT_SETTINGS,
  SheetsSettingTab,
  resolveEffectiveCurrency,
  resolveEffectiveLocale,
  settingsToFormatOptions,
  type SheetsSettings,
} from "./settings";
import { ImportSpreadsheetModal } from "./ui/ImportSpreadsheetModal";
import { TemplatePickerModal } from "./ui/TemplatePickerModal";
import {
  parseSheetEmbedSrc,
  registerNativeSheetEmbed,
  SheetEmbedChild,
} from "./ui/EmbedRenderer";
import { ExchangeRateService } from "./services/ExchangeRateService";
import { SheetGraphSync } from "./ui/SheetGraphSync";
import { SheetView, VIEW_TYPE_SHEET } from "./views/SheetView";

export default class SheetsPlugin extends Plugin {
  override settings: SheetsSettings = Object.assign({}, DEFAULT_SETTINGS);
  private graphSync: SheetGraphSync | null = null;
  readonly exchangeRates = new ExchangeRateService(
    () => this.settings.enableLiveExchangeRates,
    () => this.settings.exchangeRateCache,
    async (cache) => {
      this.settings.exchangeRateCache = cache;
      await this.saveData(this.settings);
    },
  );

  override async onload(): Promise<void> {
    await this.loadSettings();
    await this.syncLocale();

    this.registerView(
      VIEW_TYPE_SHEET,
      (leaf: WorkspaceLeaf) => new SheetView(leaf, this),
    );

    try {
      this.registerExtensions(["sheet"], VIEW_TYPE_SHEET);
    } catch {
      new Notice(t("ntc.extTaken"));
    }

    this.addRibbonIcon("table", t("cmd.new"), () => {
      void this.createNewSheet();
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((item) => {
          item
            .setTitle(t("cmd.newFolder"))
            .setIcon("table")
            .onClick(() => {
              void this.createNewSheet(file.path);
            });
        });
      }),
    );

    this.addCommand({
      id: "create-sheet",
      name: t("cmd.new"),
      callback: () => {
        void this.createNewSheet();
      },
    });

    this.addCommand({
      id: "create-sheet-from-template",
      name: t("cmd.fromTpl"),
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
      id: "toggle-read-mode",
      name: t("cmd.toggleRead"),
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(SheetView);
        if (!view || !view.getStore()) return false;
        if (!checking) {
          view.toggleReadOnly();
        }
        return true;
      },
    });

    this.addCommand({
      id: "refresh-exchange-rates",
      name: t("cmd.refreshFx"),
      callback: () => {
        if (!this.settings.enableLiveExchangeRates) {
          new Notice(t("ntc.fxDisabled"));
          return;
        }
        void this.exchangeRates.refresh(true).then((ok) => {
          new Notice(ok ? t("ntc.fxUpdated") : t("ntc.fxErr"));
        });
      },
    });

    this.addCommand({
      id: "import-spreadsheet",
      name: t("cmd.importSheet"),
      callback: () => {
        const activeView = this.app.workspace.getActiveViewOfType(SheetView);
        if (activeView && activeView.getStore() && !activeView.isReadOnly()) {
          activeView.openImportModal();
          return;
        }
        const defaultDec = getLocaleMeta(
          resolveEffectiveLocale(this.settings),
        ).decimalSep;
        new ImportSpreadsheetModal(this.app, {
          allowTabsDestination: false,
          defaultDecimalSep: defaultDec,
          onConfirm: ({ baseName, sheets }) => {
            if (sheets.length === 0) return;
            void this.createSheetFromWorkbook(
              {
                version: 1,
                activeSheet: sheets[0]?.id,
                sheets,
              },
              undefined,
              baseName,
            );
          },
        }).open();
      },
    });

    this.addCommand({
      id: "print-sheet",
      name: t("menu.print"),
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(SheetView);
        if (!view || !view.getStore()) return false;
        if (!checking) {
          void view.printActiveSheet();
        }
        return true;
      },
    });

    this.addCommand({
      id: "export-markdown",
      name: t("cmd.expMd"),
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(SheetView);
        if (!view || !view.getStore()) return false;
        if (!checking) {
          view.exportToMarkdownFile();
        }
        return true;
      },
    });

    this.addCommand({
      id: "export-csv",
      name: t("cmd.expCsv"),
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(SheetView);
        if (!view || !view.getStore()) return false;
        if (!checking) {
          view.exportToCsvFile();
        }
        return true;
      },
    });

    this.addCommand({
      id: "convert-markdown-table",
      name: t("cmd.convMd"),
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
    const getExchangeRate = (from: string, to: string): number | null =>
      this.exchangeRates.getRate(from, to);
    const unregisterEmbed = registerNativeSheetEmbed(
      this.app,
      () => settingsToFormatOptions(this.settings),
      getExchangeRate,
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
            new SheetEmbedChild(
              container,
              this.app,
              file,
              target,
              () => settingsToFormatOptions(this.settings),
              getExchangeRate,
            ),
          );
        });
      });
    }

    // Refresh open SheetViews whenever live FX rates finish fetching
    this.register(
      this.exchangeRates.subscribe(() => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_SHEET)) {
          if (leaf.view instanceof SheetView) {
            leaf.view.onExchangeRatesUpdated();
          }
        }
      }),
    );

    this.syncGraphViewIntegration();
    this.addSettingTab(new SheetsSettingTab(this.app, this));
  }

  private syncGraphViewIntegration(): void {
    if (this.settings.enableGraphView) {
      if (!this.graphSync) {
        this.graphSync = new SheetGraphSync(this.app);
        this.addChild(this.graphSync);
      }
    } else if (this.graphSync) {
      this.removeChild(this.graphSync);
      this.graphSync = null;
    }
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
    await this.syncLocale();
    this.syncGraphViewIntegration();
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof SheetView) {
        leaf.view.onSettingsChanged();
      }
    });
  }

  private async syncLocale(): Promise<void> {
    const loc = resolveEffectiveLocale(this.settings);
    setActiveLocale(loc);
    setCustomLocaleOverrides(null);

    // Optional user override file at <configDir>/plugins/sheets/locales/<lang>.json
    try {
      const overridePath = normalizePath(
        `${this.app.vault.configDir}/plugins/${this.manifest.id}/locales/${loc}.json`,
      );
      if (await this.app.vault.adapter.exists(overridePath)) {
        const raw = await this.app.vault.adapter.read(overridePath);
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          setCustomLocaleOverrides(parsed as Record<string, string>);
        }
      }
    } catch {
      // Ignore missing or invalid custom override files
    }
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
    const activeLeaf = this.app.workspace.getMostRecentLeaf();
    const reuseEmpty = activeLeaf?.view?.getViewType() === "empty";
    const leaf = this.app.workspace.getLeaf(reuseEmpty ? false : "tab");
    await leaf.openFile(file);
  }
}
