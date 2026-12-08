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
import { t, type TranslationKey } from "./i18n/index";
import { getLocaleMeta } from "./i18n/localeMeta";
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

const BUILTIN_CURRENCY_CODES: Record<string, string> = {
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
  return getLocaleMeta(resolveEffectiveLocale(settings)).currency;
}

export function resolveEffectiveCsvDelimiter(
  settings: SheetsSettings,
): CsvDelimiter {
  if (settings.csvDelimiter === "," || settings.csvDelimiter === ";") {
    return settings.csvDelimiter;
  }
  return getLocaleMeta(resolveEffectiveLocale(settings)).csvDelimiter;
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

const UI_VISIBILITY_ITEMS: ReadonlyArray<{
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
  nameKey: TranslationKey;
  descKey: TranslationKey;
}> = [
  { key: "showToolbar", nameKey: "set.ui.tb.name", descKey: "set.ui.tb.desc" },
  { key: "showFormulaBar", nameKey: "set.ui.fx.name", descKey: "set.ui.fx.desc" },
  { key: "showSheetTabs", nameKey: "set.ui.tabs.name", descKey: "set.ui.tabs.desc" },
  { key: "showStatusSummary", nameKey: "set.ui.sum.name", descKey: "set.ui.sum.desc" },
  { key: "showGridlines", nameKey: "set.ui.grid.name", descKey: "set.ui.grid.desc" },
  { key: "showColumnHeaders", nameKey: "set.ui.colH.name", descKey: "set.ui.colH.desc" },
  { key: "showRowHeaders", nameKey: "set.ui.rowH.name", descKey: "set.ui.rowH.desc" },
  { key: "showAddButtons", nameKey: "set.ui.add.name", descKey: "set.ui.add.desc" },
  { key: "showMobileBar", nameKey: "set.ui.mob.name", descKey: "set.ui.mob.desc" },
];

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
    const opts: Record<string, string> = {
      auto: t("set.curr.auto"),
      ...BUILTIN_CURRENCY_CODES,
    };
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
        heading: t("set.grp.fmt"),
        items: [
          {
            name: t("set.curr.name"),
            desc: t("set.curr.desc"),
            control: {
              type: "dropdown",
              key: "defaultCurrency",
              defaultValue: DEFAULT_SETTINGS.defaultCurrency,
              options: this.getCurrencyDropdownOptions(),
            },
          },
          {
            name: t("set.loc.name"),
            desc: t("set.loc.desc"),
            control: {
              type: "text",
              key: "locale",
              placeholder: t("set.loc.ph"),
              defaultValue: DEFAULT_SETTINGS.locale,
            },
          },
          {
            name: t("set.dec.name"),
            desc: t("set.dec.desc"),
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
            name: t("set.locFn.name"),
            desc: t("set.locFn.desc"),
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
        heading: t("set.grp.cc"),
        emptyState: t("set.cc.empty"),
        addItem: {
          name: t("set.cc.add"),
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
          desc: t("set.cc.itemDesc", {
            name: c.name,
            decimals: c.decimals,
            pos: t(c.position === "suffix" ? "set.cc.suffix" : "set.cc.prefix"),
          }),
        })),
      },
      {
        type: "group",
        id: "new-spreadsheets",
        heading: t("set.grp.new"),
        items: [
          {
            name: t("set.cols.name"),
            desc: t("set.cols.desc"),
            control: {
              type: "number",
              key: "defaultColCount",
              min: 1,
              max: 1000,
              defaultValue: DEFAULT_SETTINGS.defaultColCount,
            },
          },
          {
            name: t("set.rows.name"),
            desc: t("set.rows.desc"),
            control: {
              type: "number",
              key: "defaultRowCount",
              min: 1,
              max: 10000,
              defaultValue: DEFAULT_SETTINGS.defaultRowCount,
            },
          },
          {
            name: t("set.frz.name"),
            desc: t("set.frz.desc"),
            control: {
              type: "toggle",
              key: "freezeFirstRow",
              defaultValue: DEFAULT_SETTINGS.freezeFirstRow,
            },
          },
          {
            name: t("set.dir.name"),
            desc: t("set.dir.desc"),
            control: {
              type: "text",
              key: "defaultFolder",
              placeholder: t("set.dir.ph"),
              defaultValue: DEFAULT_SETTINGS.defaultFolder,
            },
          },
        ],
      },
      {
        type: "group",
        id: "interface",
        heading: t("set.grp.ui"),
        items: UI_VISIBILITY_ITEMS.map((item) => ({
          name: t(item.nameKey),
          desc: t(item.descKey),
          control: {
            type: "toggle" as const,
            key: item.key,
            defaultValue: DEFAULT_SETTINGS[item.key],
          },
        })),
      },
      {
        type: "group",
        id: "appearance",
        heading: t("set.grp.app"),
        items: [
          {
            name: t("set.strp.name"),
            desc: t("set.strp.desc"),
            control: {
              type: "toggle",
              key: "stripedRows",
              defaultValue: DEFAULT_SETTINGS.stripedRows,
            },
          },
          {
            name: t("set.dens.name"),
            desc: t("set.dens.desc"),
            control: {
              type: "dropdown",
              key: "rowDensity",
              defaultValue: DEFAULT_SETTINGS.rowDensity,
              options: {
                compact: t("set.dens.comp"),
                comfortable: t("set.dens.comf"),
              },
            },
          },
        ],
      },
      {
        type: "group",
        id: "io",
        heading: t("set.grp.io"),
        items: [
          {
            name: t("set.csv.name"),
            desc: t("set.csv.desc"),
            control: {
              type: "dropdown",
              key: "csvDelimiter",
              defaultValue: DEFAULT_SETTINGS.csvDelimiter,
              options: {
                auto: t("set.csv.auto"),
                ",": t("set.csv.comma"),
                ";": t("set.csv.semi"),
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

    new Setting(containerEl).setName(t("set.grp.fmt")).setHeading();

    new Setting(containerEl)
      .setName(t("set.curr.name"))
      .setDesc(t("set.curr.desc"))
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
      .setName(t("set.loc.name"))
      .setDesc(t("set.loc.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("set.loc.ph"))
          .setValue(this.plugin.settings.locale)
          .onChange((value) => {
            this.plugin.settings.locale = value.trim();
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("set.dec.name"))
      .setDesc(t("set.dec.desc"))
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
      .setName(t("set.locFn.name"))
      .setDesc(t("set.locFn.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.localizedFormulas)
          .onChange((value) => {
            this.plugin.settings.localizedFormulas = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("set.grp.cc"))
      .setDesc(t("set.cc.desc"))
      .addButton((btn) =>
        btn.setButtonText(t("set.cc.addBtn")).onClick(() => {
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
        .setDesc(
          t("set.cc.itemDesc", {
            name: c.name,
            decimals: c.decimals,
            pos: t(c.position === "suffix" ? "set.cc.suffix" : "set.cc.prefix"),
          }),
        )
        .addExtraButton((btn) =>
          btn
            .setIcon("trash-2")
            .setTooltip(t("set.cc.remove"))
            .onClick(() => {
              this.plugin.settings.customCurrencies.splice(i, 1);
              void this.plugin.saveSettings().then(() => this.display());
            }),
        );
    }

    new Setting(containerEl).setName(t("set.grp.new")).setHeading();

    new Setting(containerEl)
      .setName(t("set.cols.name"))
      .setDesc(t("set.cols.desc"))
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
      .setName(t("set.rows.name"))
      .setDesc(t("set.rows.desc"))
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
      .setName(t("set.frz.name"))
      .setDesc(t("set.frz.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.freezeFirstRow)
          .onChange((value) => {
            this.plugin.settings.freezeFirstRow = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("set.dir.name"))
      .setDesc(t("set.dir.desc"))
      .addText((text) =>
        text
          .setPlaceholder(t("set.dir.ph"))
          .setValue(this.plugin.settings.defaultFolder)
          .onChange((value) => {
            this.plugin.settings.defaultFolder = value.trim();
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName(t("set.grp.ui")).setHeading();

    for (const item of UI_VISIBILITY_ITEMS) {
      new Setting(containerEl)
        .setName(t(item.nameKey))
        .setDesc(t(item.descKey))
        .addToggle((toggle) =>
          toggle
            .setValue(this.plugin.settings[item.key])
            .onChange((value) => {
              this.plugin.settings[item.key] = value;
              void this.plugin.saveSettings();
            }),
        );
    }

    new Setting(containerEl).setName(t("set.grp.app")).setHeading();

    new Setting(containerEl)
      .setName(t("set.strp.name"))
      .setDesc(t("set.strp.desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.stripedRows)
          .onChange((value) => {
            this.plugin.settings.stripedRows = value;
            void this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("set.dens.name"))
      .setDesc(t("set.dens.desc"))
      .addDropdown((dropdown) =>
        dropdown
          .addOption("compact", t("set.dens.comp"))
          .addOption("comfortable", t("set.dens.comf"))
          .setValue(this.plugin.settings.rowDensity)
          .onChange((value) => {
            if (value === "compact" || value === "comfortable") {
              this.plugin.settings.rowDensity = value;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl).setName(t("set.grp.io")).setHeading();

    new Setting(containerEl)
      .setName(t("set.csv.name"))
      .setDesc(t("set.csv.desc"))
      .addDropdown((dropdown) =>
        dropdown
          .addOption("auto", t("set.csv.auto"))
          .addOption(",", t("set.csv.comma"))
          .addOption(";", t("set.csv.semi"))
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
    this.setTitle(t("set.cc.add"));

    new Setting(contentEl).setName(t("set.cc.code")).addText((inp) =>
      inp.setPlaceholder("BTC").onChange((v) => {
        this.code = v.trim().toUpperCase().slice(0, 8);
      }),
    );
    new Setting(contentEl).setName(t("set.cc.symbol")).addText((inp) =>
      inp.setPlaceholder("₿").onChange((v) => {
        this.symbol = v.trim().slice(0, 6);
      }),
    );
    new Setting(contentEl).setName(t("set.cc.label")).addText((inp) =>
      inp.setPlaceholder("Bitcoin").onChange((v) => {
        this.name = v.trim();
      }),
    );
    new Setting(contentEl).setName(t("set.cc.decimals")).addSlider((s) =>
      s
        .setLimits(0, 8, 1)
        .setValue(this.decimals)
        .onChange((v) => {
          this.decimals = v;
        }),
    );
    new Setting(contentEl).setName(t("set.cc.pos")).addDropdown((d) =>
      d
        .addOption("prefix", t("set.cc.before"))
        .addOption("suffix", t("set.cc.after"))
        .setValue(this.position)
        .onChange((v) => {
          this.position = v === "suffix" ? "suffix" : "prefix";
        }),
    );
    new Setting(contentEl).setName(t("set.cc.space")).addToggle((tg) =>
      tg.setValue(this.space).onChange((v) => {
        this.space = v;
      }),
    );
    new Setting(contentEl).setName(t("set.cc.decSep")).addDropdown((d) =>
      d
        .addOption(".", t("set.cc.dot"))
        .addOption(",", t("set.cc.comma"))
        .setValue(this.decimalSep)
        .onChange((v) => {
          this.decimalSep = v === "," ? "," : ".";
        }),
    );
    new Setting(contentEl).setName(t("set.cc.thoSep")).addDropdown((d) =>
      d
        .addOption(",", t("set.cc.comma"))
        .addOption(".", t("set.cc.dot"))
        .addOption(" ", t("set.cc.spOpt"))
        .addOption("", t("set.cc.none"))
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
          .setButtonText(t("menu.save"))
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
      .addButton((b) =>
        b.setButtonText(t("menu.cancel")).onClick(() => this.close()),
      );
  }
}
