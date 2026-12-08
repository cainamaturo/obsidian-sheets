import {
  App,
  Modal,
  PluginSettingTab,
  Setting,
  getLanguage,
  requireApiVersion,
  type SettingDefinitionItem,
} from "obsidian";
import type { CustomCurrencyDef, FormatOptions } from "./format/formatter";
import type { CsvDelimiter } from "./io/csv";
import type SheetsPlugin from "./main";

export type RowDensity = "compact" | "comfortable";

export interface SheetsSettings {
  defaultCurrency: string;
  customCurrencies: CustomCurrencyDef[];
  locale: string;
  defaultDecimals: number;
  localizedFormulas: boolean;
  defaultRowCount: number;
  defaultColCount: number;
  freezeFirstRow: boolean;
  defaultFolder: string;
  // Granular UI visibility
  showToolbar: boolean;
  showFormulaBar: boolean;
  showSheetTabs: boolean;
  showStatusSummary: boolean;
  showGridlines: boolean;
  showColumnHeaders: boolean;
  showRowHeaders: boolean;
  showAddButtons: boolean;
  showMobileBar: boolean;
  // Appearance & I/O
  stripedRows: boolean;
  rowDensity: RowDensity;
  csvDelimiter: "auto" | CsvDelimiter;
  recentColors: string[];
}

export const DEFAULT_SETTINGS: SheetsSettings = {
  defaultCurrency: "auto",
  customCurrencies: [],
  locale: "",
  defaultDecimals: 2,
  localizedFormulas: false,
  defaultRowCount: 10,
  defaultColCount: 5,
  freezeFirstRow: false,
  defaultFolder: "",
  showToolbar: true,
  showFormulaBar: true,
  showSheetTabs: true,
  showStatusSummary: true,
  showGridlines: true,
  showColumnHeaders: true,
  showRowHeaders: true,
  showAddButtons: true,
  showMobileBar: true,
  stripedRows: false,
  rowDensity: "comfortable",
  csvDelimiter: "auto",
  recentColors: [],
};

const BUILTIN_CURRENCIES: Record<string, string> = {
  auto: "Automatic (match Obsidian language)",
  USD: "USD ($)",
  EUR: "EUR (€)",
  BRL: "BRL (R$)",
  GBP: "GBP (£)",
  JPY: "JPY (¥)",
  CNY: "CNY (¥)",
  KRW: "KRW (₩)",
  CAD: "CAD ($)",
  AUD: "AUD ($)",
  CHF: "CHF",
  INR: "INR (₹)",
  MXN: "MXN ($)",
  PLN: "PLN (zł)",
  RUB: "RUB (₽)",
  SEK: "SEK (kr)",
  NOK: "NOK (kr)",
  DKK: "DKK (kr)",
  TRY: "TRY (₺)",
  ARS: "ARS ($)",
  CLP: "CLP ($)",
};

const LOCALE_CURRENCY_FALLBACK: Record<string, string> = {
  "pt-br": "BRL",
  pt: "EUR",
  "en-gb": "GBP",
  en: "USD",
  de: "EUR",
  fr: "EUR",
  es: "EUR",
  it: "EUR",
  nl: "EUR",
  fi: "EUR",
  el: "EUR",
  ja: "JPY",
  ko: "KRW",
  zh: "CNY",
  "zh-tw": "TWD",
  ru: "RUB",
  pl: "PLN",
  sv: "SEK",
  no: "NOK",
  nn: "NOK",
  da: "DKK",
  cs: "CZK",
  hu: "HUF",
  ro: "RON",
  tr: "TRY",
  uk: "UAH",
  hi: "INR",
  ar: "SAR",
  he: "ILS",
  th: "THB",
  vi: "VND",
  id: "IDR",
};

export function resolveEffectiveLocale(settings: SheetsSettings): string {
  if (settings.locale.trim()) return settings.locale.trim();
  try {
    if (requireApiVersion("1.8.7")) {
      const lang = getLanguage();
      if (lang) return lang;
    }
  } catch {
    // Fallback outside Obsidian runtime
  }
  return "en";
}

export function resolveEffectiveCurrency(settings: SheetsSettings): string {
  if (settings.defaultCurrency && settings.defaultCurrency !== "auto") {
    return settings.defaultCurrency.toUpperCase();
  }
  const loc = resolveEffectiveLocale(settings).toLowerCase();
  const base = loc.split("-")[0] ?? "en";
  return (
    LOCALE_CURRENCY_FALLBACK[loc] ??
    LOCALE_CURRENCY_FALLBACK[base] ??
    "USD"
  );
}

export function settingsToFormatOptions(
  settings: SheetsSettings,
): FormatOptions {
  return {
    locale: resolveEffectiveLocale(settings),
    defaultCurrency: resolveEffectiveCurrency(settings),
    defaultDecimals: settings.defaultDecimals,
    customCurrencies: settings.customCurrencies,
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

  private getCurrencyDropdownOptions(): Record<string, string> {
    const opts: Record<string, string> = { ...BUILTIN_CURRENCIES };
    for (const c of this.plugin.settings.customCurrencies) {
      opts[c.code] = `${c.code} (${c.symbol}) — ${c.name}`;
    }
    return opts;
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: "group",
        id: "formatting",
        heading: "Formatting and localization",
        items: [
          {
            name: "Default currency",
            desc: "Currency used when formatting currency cells. Automatic matches your Obsidian language.",
            control: {
              type: "dropdown",
              key: "defaultCurrency",
              defaultValue: DEFAULT_SETTINGS.defaultCurrency,
              options: this.getCurrencyDropdownOptions(),
            },
          },
          {
            name: "Number and date locale",
            desc: "Leave blank to follow your Obsidian language, or enter a locale tag such as en-US or pt-BR.",
            control: {
              type: "text",
              key: "locale",
              placeholder: "Match Obsidian language",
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
          {
            name: "Use localized formula names",
            desc: "Display and accept localized function names (such as SOMA in Portuguese). Formulas always save in canonical English.",
            control: {
              type: "toggle",
              key: "localizedFormulas",
              defaultValue: DEFAULT_SETTINGS.localizedFormulas,
            },
          },
        ],
      },
      {
        type: "list",
        id: "custom-currencies",
        heading: "Custom currencies",
        emptyState: "No custom currencies added yet.",
        addItem: {
          name: "Add custom currency",
          action: () => {
            new CustomCurrencyModal(this.app, (def) => {
              const existing = this.plugin.settings.customCurrencies.filter(
                (c) => c.code !== def.code,
              );
              this.plugin.settings.customCurrencies = [...existing, def];
              void this.plugin.saveSettings().then(() => {
                this.update();
              });
            }).open();
          },
        },
        onDelete: (index: number) => {
          this.plugin.settings.customCurrencies.splice(index, 1);
          void this.plugin.saveSettings().then(() => {
            this.update();
          });
        },
        items: this.plugin.settings.customCurrencies.map((c) => ({
          name: `${c.code} (${c.symbol})`,
          desc: `${c.name} · ${c.decimals} decimals · ${c.position === "suffix" ? "suffix" : "prefix"}`,
        })),
      },
      {
        type: "group",
        id: "new-spreadsheets",
        heading: "New spreadsheets",
        items: [
          {
            name: "Starter columns",
            desc: "Initial number of columns created in a new spreadsheet.",
            control: {
              type: "number",
              key: "defaultColCount",
              min: 1,
              max: 1000,
              defaultValue: DEFAULT_SETTINGS.defaultColCount,
            },
          },
          {
            name: "Starter rows",
            desc: "Initial number of rows created in a new spreadsheet.",
            control: {
              type: "number",
              key: "defaultRowCount",
              min: 1,
              max: 10000,
              defaultValue: DEFAULT_SETTINGS.defaultRowCount,
            },
          },
          {
            name: "Freeze first row by default",
            desc: "Pin row 1 to the top on newly created spreadsheets.",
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
              placeholder: "Vault root",
              defaultValue: DEFAULT_SETTINGS.defaultFolder,
            },
          },
        ],
      },
      {
        type: "group",
        id: "interface",
        heading: "Interface elements",
        items: [
          {
            name: "Show formatting toolbar",
            desc: "Display formatting controls above the spreadsheet.",
            control: {
              type: "toggle",
              key: "showToolbar",
              defaultValue: DEFAULT_SETTINGS.showToolbar,
            },
          },
          {
            name: "Show formula bar",
            desc: "Display the formula input bar above the grid.",
            control: {
              type: "toggle",
              key: "showFormulaBar",
              defaultValue: DEFAULT_SETTINGS.showFormulaBar,
            },
          },
          {
            name: "Show bottom sheets bar",
            desc: "Display the sheet tabs bar at the bottom of the view.",
            control: {
              type: "toggle",
              key: "showSheetTabs",
              defaultValue: DEFAULT_SETTINGS.showSheetTabs,
            },
          },
          {
            name: "Show selection summary",
            desc: "Display live sum, average, and count for multi-cell selections.",
            control: {
              type: "toggle",
              key: "showStatusSummary",
              defaultValue: DEFAULT_SETTINGS.showStatusSummary,
            },
          },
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
            name: "Show column headers",
            desc: "Display the A, B, C column header row.",
            control: {
              type: "toggle",
              key: "showColumnHeaders",
              defaultValue: DEFAULT_SETTINGS.showColumnHeaders,
            },
          },
          {
            name: "Show row headers",
            desc: "Display the 1, 2, 3 row number gutter.",
            control: {
              type: "toggle",
              key: "showRowHeaders",
              defaultValue: DEFAULT_SETTINGS.showRowHeaders,
            },
          },
          {
            name: "Show quick add buttons",
            desc: "Display + buttons next to the last row and column headers.",
            control: {
              type: "toggle",
              key: "showAddButtons",
              defaultValue: DEFAULT_SETTINGS.showAddButtons,
            },
          },
          {
            name: "Show mobile action bar",
            desc: "Display the touch action bar on mobile devices.",
            control: {
              type: "toggle",
              key: "showMobileBar",
              defaultValue: DEFAULT_SETTINGS.showMobileBar,
            },
          },
        ],
      },
      {
        type: "group",
        id: "appearance",
        heading: "Appearance",
        items: [
          {
            name: "Alternating row shading",
            desc: "Shade every second row using your theme's alternating table color.",
            control: {
              type: "toggle",
              key: "stripedRows",
              defaultValue: DEFAULT_SETTINGS.stripedRows,
            },
          },
          {
            name: "Row density",
            desc: "Choose compact rows for dense lists or comfortable rows for reading.",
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
        ],
      },
      {
        type: "group",
        id: "io",
        heading: "Import and export",
        items: [
          {
            name: "CSV delimiter",
            desc: "Delimiter used when exporting CSV files.",
            control: {
              type: "dropdown",
              key: "csvDelimiter",
              defaultValue: DEFAULT_SETTINGS.csvDelimiter,
              options: {
                auto: "Automatic (match locale)",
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

    new Setting(containerEl).setName("Formatting and localization").setHeading();

    new Setting(containerEl)
      .setName("Default currency")
      .setDesc("Currency used when formatting currency cells. Automatic matches your Obsidian language.")
      .addDropdown((dropdown) => {
        dropdown.addOptions(this.getCurrencyDropdownOptions());
        dropdown
          .setValue(this.plugin.settings.defaultCurrency)
          .onChange((value) => {
            this.plugin.settings.defaultCurrency = value || "auto";
            void this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Number and date locale")
      .setDesc("Leave blank to follow your Obsidian language, or enter a locale tag such as en-US or pt-BR.")
      .addText((text) =>
        text
          .setPlaceholder("Match Obsidian language")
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

    new Setting(containerEl)
      .setName("Use localized formula names")
      .setDesc("Display and accept localized function names. Formulas always save in canonical English.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.localizedFormulas)
          .onChange((value) => {
            this.plugin.settings.localizedFormulas = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Custom currencies")
      .setDesc("Define additional currencies with custom symbols and separators.")
      .addButton((btn) =>
        btn.setButtonText("Add currency").onClick(() => {
          new CustomCurrencyModal(this.app, (def) => {
            const existing = this.plugin.settings.customCurrencies.filter(
              (c) => c.code !== def.code,
            );
            this.plugin.settings.customCurrencies = [...existing, def];
            void this.plugin.saveSettings().then(() => this.display());
          }).open();
        }),
      );

    for (let i = 0; i < this.plugin.settings.customCurrencies.length; i++) {
      const c = this.plugin.settings.customCurrencies[i]!;
      new Setting(containerEl)
        .setName(`${c.code} (${c.symbol})`)
        .setDesc(`${c.name} · ${c.decimals} decimals`)
        .addExtraButton((btn) =>
          btn
            .setIcon("trash-2")
            .setTooltip("Remove currency")
            .onClick(() => {
              this.plugin.settings.customCurrencies.splice(i, 1);
              void this.plugin.saveSettings().then(() => this.display());
            }),
        );
    }

    new Setting(containerEl).setName("New spreadsheets").setHeading();

    new Setting(containerEl)
      .setName("Starter columns")
      .setDesc("Initial number of columns created in a new spreadsheet.")
      .addText((text) =>
        text
          .setPlaceholder("5")
          .setValue(String(this.plugin.settings.defaultColCount))
          .onChange((value) => {
            const parsed = Number.parseInt(value, 10);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000) {
              this.plugin.settings.defaultColCount = parsed;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Starter rows")
      .setDesc("Initial number of rows created in a new spreadsheet.")
      .addText((text) =>
        text
          .setPlaceholder("10")
          .setValue(String(this.plugin.settings.defaultRowCount))
          .onChange((value) => {
            const parsed = Number.parseInt(value, 10);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 10000) {
              this.plugin.settings.defaultRowCount = parsed;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Freeze first row by default")
      .setDesc("Pin row 1 to the top on newly created spreadsheets.")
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
          .setPlaceholder("Vault root")
          .setValue(this.plugin.settings.defaultFolder)
          .onChange((value) => {
            this.plugin.settings.defaultFolder = value.trim();
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName("Interface elements").setHeading();

    const toggles: Array<{
      key:
        | "showToolbar"
        | "showFormulaBar"
        | "showSheetTabs"
        | "showStatusSummary"
        | "showGridlines"
        | "showColumnHeaders"
        | "showRowHeaders"
        | "showAddButtons"
        | "showMobileBar";
      name: string;
      desc: string;
    }> = [
      { key: "showToolbar", name: "Show formatting toolbar", desc: "Display formatting controls above the spreadsheet." },
      { key: "showFormulaBar", name: "Show formula bar", desc: "Display the formula input bar above the grid." },
      { key: "showSheetTabs", name: "Show bottom sheets bar", desc: "Display the sheet tabs bar at the bottom of the view." },
      { key: "showStatusSummary", name: "Show selection summary", desc: "Display live sum, average, and count for multi-cell selections." },
      { key: "showGridlines", name: "Show gridlines", desc: "Display subtle cell borders inherited from your active theme." },
      { key: "showColumnHeaders", name: "Show column headers", desc: "Display the A, B, C column header row." },
      { key: "showRowHeaders", name: "Show row headers", desc: "Display the 1, 2, 3 row number gutter." },
      { key: "showAddButtons", name: "Show quick add buttons", desc: "Display + buttons next to the last row and column headers." },
      { key: "showMobileBar", name: "Show mobile action bar", desc: "Display the touch action bar on mobile devices." },
    ];

    for (const item of toggles) {
      new Setting(containerEl)
        .setName(item.name)
        .setDesc(item.desc)
        .addToggle((toggle) =>
          toggle
            .setValue(this.plugin.settings[item.key])
            .onChange((value) => {
              this.plugin.settings[item.key] = value;
              void this.plugin.saveSettings();
            }),
        );
    }

    new Setting(containerEl).setName("Appearance").setHeading();

    new Setting(containerEl)
      .setName("Alternating row shading")
      .setDesc("Shade every second row using your theme's alternating table color.")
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
      .setDesc("Choose compact rows for dense lists or comfortable rows for reading.")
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

    new Setting(containerEl).setName("Import and export").setHeading();

    new Setting(containerEl)
      .setName("CSV delimiter")
      .setDesc("Delimiter used when exporting CSV files.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("auto", "Automatic (match locale)")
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

class CustomCurrencyModal extends Modal {
  private code = "";
  private symbol = "";
  private name = "";
  private decimals = 2;
  private position: "prefix" | "suffix" = "prefix";
  private space = true;
  private decimalSep: "." | "," = ".";
  private thousandsSep: "," | "." | " " | "" = ",";

  constructor(
    app: App,
    private readonly onSave: (def: CustomCurrencyDef) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle("Add custom currency");

    new Setting(contentEl).setName("Code").addText((t) =>
      t.setPlaceholder("BTC").onChange((v) => {
        this.code = v.trim().toUpperCase().slice(0, 8);
      }),
    );
    new Setting(contentEl).setName("Symbol").addText((t) =>
      t.setPlaceholder("₿").onChange((v) => {
        this.symbol = v.trim().slice(0, 6);
      }),
    );
    new Setting(contentEl).setName("Label").addText((t) =>
      t.setPlaceholder("Bitcoin").onChange((v) => {
        this.name = v.trim();
      }),
    );
    new Setting(contentEl).setName("Decimal places").addSlider((s) =>
      s
        .setLimits(0, 8, 1)
        .setValue(this.decimals)
        .onChange((v) => {
          this.decimals = v;
        }),
    );
    new Setting(contentEl).setName("Symbol position").addDropdown((d) =>
      d
        .addOption("prefix", "Before number")
        .addOption("suffix", "After number")
        .setValue(this.position)
        .onChange((v) => {
          this.position = v === "suffix" ? "suffix" : "prefix";
        }),
    );
    new Setting(contentEl).setName("Space between symbol and number").addToggle((t) =>
      t.setValue(this.space).onChange((v) => {
        this.space = v;
      }),
    );
    new Setting(contentEl).setName("Decimal separator").addDropdown((d) =>
      d
        .addOption(".", "Dot (.)")
        .addOption(",", "Comma (,)")
        .setValue(this.decimalSep)
        .onChange((v) => {
          this.decimalSep = v === "," ? "," : ".";
        }),
    );
    new Setting(contentEl).setName("Thousands separator").addDropdown((d) =>
      d
        .addOption(",", "Comma (,)")
        .addOption(".", "Dot (.)")
        .addOption(" ", "Space")
        .addOption("", "None")
        .setValue(this.thousandsSep)
        .onChange((v) => {
          if (v === "," || v === "." || v === " " || v === "") {
            this.thousandsSep = v;
          }
        }),
    );

    new Setting(contentEl)
      .addButton((b) =>
        b
          .setButtonText("Save")
          .setCta()
          .onClick(() => {
            if (!this.code || !this.symbol) return;
            this.onSave({
              code: this.code,
              symbol: this.symbol,
              name: this.name || this.code,
              decimals: this.decimals,
              position: this.position,
              space: this.space,
              decimalSep: this.decimalSep,
              thousandsSep: this.thousandsSep,
            });
            this.close();
          }),
      )
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
  }
}
