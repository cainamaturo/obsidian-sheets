import {
  App,
  PluginSettingTab,
  Setting,
  type SettingDefinitionItem,
} from "obsidian";
import type { FormatOptions } from "./format/formatter";
import type { CsvDelimiter } from "./io/csv";
import type SheetsPlugin from "./main";

export type RowDensity = "compact" | "comfortable";

export interface SheetsSettings {
  defaultCurrency: string;
  locale: string;
  defaultDecimals: number;
  defaultRowCount: number;
  defaultColCount: number;
  freezeFirstRow: boolean;
  showGridlines: boolean;
  stripedRows: boolean;
  rowDensity: RowDensity;
  showFormulaBar: boolean;
  csvDelimiter: "auto" | CsvDelimiter;
  defaultFolder: string;
}

export const DEFAULT_SETTINGS: SheetsSettings = {
  defaultCurrency: "USD",
  locale: "",
  defaultDecimals: 2,
  defaultRowCount: 50,
  defaultColCount: 8,
  freezeFirstRow: true,
  showGridlines: true,
  stripedRows: false,
  rowDensity: "comfortable",
  showFormulaBar: true,
  csvDelimiter: "auto",
  defaultFolder: "",
};

export function settingsToFormatOptions(
  settings: SheetsSettings,
): FormatOptions {
  return {
    locale: settings.locale || undefined,
    defaultCurrency: settings.defaultCurrency || "USD",
    defaultDecimals: settings.defaultDecimals,
  };
}

export class SheetsSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: SheetsPlugin,
  ) {
    super(app, plugin);
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    await super.setControlValue(key, value);
    await this.plugin.saveSettings();
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: "Formatting",
        items: [
          {
            name: "Default currency",
            desc: "Three-letter ISO currency code used when formatting currency cells.",
            control: {
              type: "text",
              key: "defaultCurrency",
              placeholder: "USD",
              defaultValue: DEFAULT_SETTINGS.defaultCurrency,
            },
          },
          {
            name: "Number and date locale",
            desc: "Leave blank to follow your system locale, or enter a tag such as en-US or pt-BR.",
            control: {
              type: "text",
              key: "locale",
              placeholder: "System default",
              defaultValue: DEFAULT_SETTINGS.locale,
            },
          },
          {
            name: "Default decimal places",
            desc: "Number of decimal places for formatted numbers and currencies.",
            control: {
              type: "slider",
              key: "defaultDecimals",
              min: 0,
              max: 6,
              step: 1,
              defaultValue: DEFAULT_SETTINGS.defaultDecimals,
            },
          },
        ],
      },
      {
        name: "New spreadsheets",
        items: [
          {
            name: "Starter rows",
            desc: "Initial number of rows created in a new spreadsheet.",
            control: {
              type: "number",
              key: "defaultRowCount",
              min: 5,
              max: 10000,
              defaultValue: DEFAULT_SETTINGS.defaultRowCount,
            },
          },
          {
            name: "Starter columns",
            desc: "Initial number of columns created in a new spreadsheet.",
            control: {
              type: "number",
              key: "defaultColCount",
              min: 1,
              max: 200,
              defaultValue: DEFAULT_SETTINGS.defaultColCount,
            },
          },
          {
            name: "Freeze first row",
            desc: "Pin row 1 as a sticky header when creating a new spreadsheet.",
            control: {
              type: "toggle",
              key: "freezeFirstRow",
              defaultValue: DEFAULT_SETTINGS.freezeFirstRow,
            },
          },
          {
            name: "Default folder",
            desc: "Folder for new spreadsheets created from the ribbon or command palette. Leave blank for vault root.",
            control: {
              type: "text",
              key: "defaultFolder",
              placeholder: "Sheets",
              defaultValue: DEFAULT_SETTINGS.defaultFolder,
            },
          },
        ],
      },
      {
        name: "Appearance",
        items: [
          {
            name: "Show gridlines",
            desc: "Display subtle cell borders inherited from your active theme.",
            control: {
              type: "toggle",
              key: "showGridlines",
              defaultValue: DEFAULT_SETTINGS.showGridlines,
            },
          },
          {
            name: "Alternating row shading",
            desc: "Shade every second row using your theme's table striping variable.",
            control: {
              type: "toggle",
              key: "stripedRows",
              defaultValue: DEFAULT_SETTINGS.stripedRows,
            },
          },
          {
            name: "Row density",
            desc: "Choose compact rows for dense ledgers or comfortable rows for easier reading.",
            control: {
              type: "dropdown",
              key: "rowDensity",
              defaultValue: DEFAULT_SETTINGS.rowDensity,
              options: {
                compact: "Compact",
                comfortable: "Comfortable",
              },
            },
          },
          {
            name: "Show formula bar",
            desc: "Display the formula bar above the grid.",
            control: {
              type: "toggle",
              key: "showFormulaBar",
              defaultValue: DEFAULT_SETTINGS.showFormulaBar,
            },
          },
        ],
      },
      {
        name: "Import and export",
        items: [
          {
            name: "CSV delimiter",
            desc: "Delimiter used when exporting CSV files.",
            control: {
              type: "dropdown",
              key: "csvDelimiter",
              defaultValue: DEFAULT_SETTINGS.csvDelimiter,
              options: {
                auto: "Comma (,)",
                ",": "Comma (,)",
                ";": "Semicolon (;)",
              },
            },
          },
        ],
      },
    ];
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Formatting").setHeading();

    new Setting(containerEl)
      .setName("Default currency")
      .setDesc("Three-letter ISO currency code used when formatting currency cells.")
      .addText((text) =>
        text
          .setPlaceholder("USD")
          .setValue(this.plugin.settings.defaultCurrency)
          .onChange((value) => {
            const clean = value.trim().toUpperCase().slice(0, 6);
            this.plugin.settings.defaultCurrency = clean || "USD";
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Number and date locale")
      .setDesc("Leave blank to follow your system locale, or enter a tag such as en-US or pt-BR.")
      .addText((text) =>
        text
          .setPlaceholder("System default")
          .setValue(this.plugin.settings.locale)
          .onChange((value) => {
            this.plugin.settings.locale = value.trim();
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Default decimal places")
      .setDesc("Number of decimal places for formatted numbers and currencies.")
      .addSlider((slider) =>
        slider
          .setLimits(0, 6, 1)
          .setValue(this.plugin.settings.defaultDecimals)
          .onChange((value) => {
            this.plugin.settings.defaultDecimals = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName("New spreadsheets").setHeading();

    new Setting(containerEl)
      .setName("Starter rows")
      .setDesc("Initial number of rows created in a new spreadsheet.")
      .addText((text) =>
        text
          .setPlaceholder("50")
          .setValue(String(this.plugin.settings.defaultRowCount))
          .onChange((value) => {
            const parsed = Number.parseInt(value, 10);
            if (Number.isInteger(parsed) && parsed >= 5 && parsed <= 10_000) {
              this.plugin.settings.defaultRowCount = parsed;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Starter columns")
      .setDesc("Initial number of columns created in a new spreadsheet.")
      .addText((text) =>
        text
          .setPlaceholder("8")
          .setValue(String(this.plugin.settings.defaultColCount))
          .onChange((value) => {
            const parsed = Number.parseInt(value, 10);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 200) {
              this.plugin.settings.defaultColCount = parsed;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Freeze first row")
      .setDesc("Pin row 1 as a sticky header when creating a new spreadsheet.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.freezeFirstRow)
          .onChange((value) => {
            this.plugin.settings.freezeFirstRow = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Default folder")
      .setDesc("Folder for new spreadsheets created from the ribbon or command palette. Leave blank for vault root.")
      .addText((text) =>
        text
          .setPlaceholder("Sheets")
          .setValue(this.plugin.settings.defaultFolder)
          .onChange((value) => {
            this.plugin.settings.defaultFolder = value.trim();
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName("Appearance").setHeading();

    new Setting(containerEl)
      .setName("Show gridlines")
      .setDesc("Display subtle cell borders inherited from your active theme.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showGridlines)
          .onChange((value) => {
            this.plugin.settings.showGridlines = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Alternating row shading")
      .setDesc("Shade every second row using your theme's table striping variable.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.stripedRows)
          .onChange((value) => {
            this.plugin.settings.stripedRows = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Row density")
      .setDesc("Choose compact rows for dense ledgers or comfortable rows for easier reading.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("compact", "Compact")
          .addOption("comfortable", "Comfortable")
          .setValue(this.plugin.settings.rowDensity)
          .onChange((value) => {
            if (value === "compact" || value === "comfortable") {
              this.plugin.settings.rowDensity = value;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Show formula bar")
      .setDesc("Display the formula bar above the grid.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showFormulaBar)
          .onChange((value) => {
            this.plugin.settings.showFormulaBar = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName("Import and export").setHeading();

    new Setting(containerEl)
      .setName("CSV delimiter")
      .setDesc("Delimiter used when exporting CSV files.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("auto", "Comma (,)")
          .addOption(",", "Comma (,)")
          .addOption(";", "Semicolon (;)")
          .setValue(this.plugin.settings.csvDelimiter)
          .onChange((value) => {
            if (value === "auto" || value === "," || value === ";") {
              this.plugin.settings.csvDelimiter = value;
              void this.plugin.saveSettings();
            }
          }),
      );
  }
}
