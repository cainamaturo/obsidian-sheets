import { setIcon } from "obsidian";
import type { CustomCurrencyDef } from "../format/formatter";
import { t, type TranslationKey } from "../i18n/index";
import {
  BORDER_STYLES,
  HEX_COLOR_RE,
  isSemanticColor,
  sanitizeFontFamily,
  SEMANTIC_COLORS,
  type BorderStyleKind,
  type CellFormat,
  type CellVAlign,
  type ColorValue,
  type SemanticColor,
} from "../model/types";
import type { BorderPreset, MergeMode, WorkbookStore } from "../state/store";
import { fontFamilyToCss } from "./cellStyles";

export const SEMANTIC_COLOR_KEYS: Record<SemanticColor, TranslationKey> = {
  red: "clr.red",
  orange: "clr.orange",
  yellow: "clr.yellow",
  green: "clr.green",
  cyan: "clr.cyan",
  blue: "clr.blue",
  purple: "clr.purple",
  pink: "clr.pink",
  muted: "clr.muted",
};

export function colorValueToCssVar(color: ColorValue | undefined): string {
  if (!color) return "";
  if (isSemanticColor(color)) {
    return color === "muted" ? "var(--text-muted)" : `var(--color-${color})`;
  }
  return color;
}

export function buildColorPickerContent(
  panelEl: HTMLElement,
  opts: {
    currentColor: ColorValue | undefined;
    recentColors: string[];
    onPick: (color: ColorValue | undefined) => void;
    onSaveRecent: (hex: string) => void;
    close: () => void;
  },
): void {
  const grid = panelEl.createDiv({ cls: "os-swatch-grid" });

  // Default / reset swatch
  const resetBtn = grid.createEl("button", {
    cls:
      opts.currentColor === undefined
        ? "clickable-icon os-swatch os-swatch-reset is-selected"
        : "clickable-icon os-swatch os-swatch-reset",
    attr: {
      type: "button",
      "aria-label": t("clr.default"),
      "aria-pressed": String(opts.currentColor === undefined),
    },
  });
  const resetIcon = resetBtn.createSpan({ attr: { "aria-hidden": "true" } });
  setIcon(resetIcon, "ban");
  resetBtn.addEventListener("click", () => {
    opts.onPick(undefined);
    opts.close();
  });

  // Obsidian semantic theme-adaptive swatches
  for (const color of SEMANTIC_COLORS) {
    const selected = opts.currentColor === color;
    const btn = grid.createEl("button", {
      cls: selected
        ? `clickable-icon os-swatch os-swatch-${color} is-selected`
        : `clickable-icon os-swatch os-swatch-${color}`,
      attr: {
        type: "button",
        "aria-label": t(SEMANTIC_COLOR_KEYS[color]),
        "aria-pressed": String(selected),
      },
    });
    if (selected) {
      const chk = btn.createSpan({
        cls: "os-swatch-check",
        attr: { "aria-hidden": "true" },
      });
      setIcon(chk, "check");
    }
    btn.addEventListener("click", () => {
      opts.onPick(color);
      opts.close();
    });
  }

  // Recent custom hex colors
  if (opts.recentColors.length > 0) {
    const recentRow = panelEl.createDiv({ cls: "os-swatch-recent" });
    for (const hex of opts.recentColors) {
      if (!HEX_COLOR_RE.test(hex)) continue;
      const selected =
        typeof opts.currentColor === "string" &&
        opts.currentColor.toLowerCase() === hex.toLowerCase();
      const btn = recentRow.createEl("button", {
        cls: selected
          ? "clickable-icon os-swatch os-swatch-custom is-selected"
          : "clickable-icon os-swatch os-swatch-custom",
        attr: {
          type: "button",
          "aria-label": hex,
          "aria-pressed": String(selected),
        },
      });
      btn.setCssProps({ "--os-swatch-hex": hex });
      if (selected) {
        const chk = btn.createSpan({
          cls: "os-swatch-check",
          attr: { "aria-hidden": "true" },
        });
        setIcon(chk, "check");
      }
      btn.addEventListener("click", () => {
        opts.onPick(hex.toLowerCase() as `#${string}`);
        opts.close();
      });
    }
  }

  // Custom color wheel row
  const customRow = panelEl.createDiv({ cls: "os-custom-color-row" });
  const initialHex =
    opts.currentColor && HEX_COLOR_RE.test(opts.currentColor)
      ? opts.currentColor
      : "#6366f1";

  const wheelInput = customRow.createEl("input", {
    type: "color",
    cls: "os-color-wheel",
    attr: { "aria-label": t("clr.wheel") },
  });
  wheelInput.value = initialHex;

  const hexInput = customRow.createEl("input", {
    type: "text",
    cls: "os-color-hex-input",
    attr: {
      "aria-label": t("clr.hex"),
      maxlength: "7",
      spellcheck: "false",
    },
  });
  hexInput.value = initialHex;

  wheelInput.addEventListener("input", () => {
    hexInput.value = wheelInput.value;
  });
  hexInput.addEventListener("input", () => {
    const val = hexInput.value.trim();
    if (HEX_COLOR_RE.test(val)) {
      wheelInput.value = val;
    }
  });

  const applyCustom = (): void => {
    const val = hexInput.value.trim();
    if (!HEX_COLOR_RE.test(val)) return;
    const normalized = val.toLowerCase() as `#${string}`;
    opts.onSaveRecent(normalized);
    opts.onPick(normalized);
    opts.close();
  };

  hexInput.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter") {
      evt.preventDefault();
      applyCustom();
    }
  });

  const applyBtn = customRow.createEl("button", {
    cls: "os-custom-color-apply",
    text: t("clr.apply"),
    attr: { type: "button" },
  });
  applyBtn.addEventListener("click", applyCustom);
}

const BORDER_PRESETS: Array<{ preset: BorderPreset; labelKey: TranslationKey; svgPath: string }> = [
  { preset: "all", labelKey: "brd.all", svgPath: "M3 3h18v18H3zM3 12h18M12 3v18" },
  { preset: "inner", labelKey: "brd.inner", svgPath: "M3 12h18M12 3v18" },
  { preset: "horizontal", labelKey: "brd.horiz", svgPath: "M3 12h18" },
  { preset: "vertical", labelKey: "brd.vert", svgPath: "M12 3v18" },
  { preset: "outer", labelKey: "brd.outer", svgPath: "M3 3h18v18H3z" },
  { preset: "left", labelKey: "brd.left", svgPath: "M3 3v18" },
  { preset: "top", labelKey: "brd.top", svgPath: "M3 3h18" },
  { preset: "right", labelKey: "brd.right", svgPath: "M21 3v18" },
  { preset: "bottom", labelKey: "brd.bottom", svgPath: "M3 21h18" },
  { preset: "clear", labelKey: "brd.clear", svgPath: "M4 4l16 16M20 4L4 20" },
];

const BORDER_STYLE_KEYS: Record<BorderStyleKind, TranslationKey> = {
  thin: "brd.thin",
  medium: "brd.medium",
  dashed: "brd.dashed",
  dotted: "brd.dotted",
  double: "brd.double",
};

export function buildBorderPickerContent(
  panelEl: HTMLElement,
  opts: {
    borderStyle: BorderStyleKind;
    borderColor: ColorValue | undefined;
    recentColors: string[];
    onSelectStyle: (style: BorderStyleKind) => void;
    onSelectColor: (color: ColorValue | undefined) => void;
    onSaveRecent: (hex: string) => void;
    onApplyPreset: (preset: BorderPreset) => void;
    close: () => void;
  },
): void {
  const presetGrid = panelEl.createDiv({ cls: "os-border-preset-grid" });
  for (const item of BORDER_PRESETS) {
    const btn = presetGrid.createEl("button", {
      cls: "clickable-icon os-border-preset-btn",
      attr: { type: "button", "aria-label": t(item.labelKey) },
    });
    const svg = btn.createSvg("svg", {
      attr: {
        viewBox: "0 0 24 24",
        width: "16",
        height: "16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      },
    });
    // Subtle dotted reference frame for partial presets
    if (item.preset !== "all" && item.preset !== "outer" && item.preset !== "clear") {
      svg.createSvg("rect", {
        attr: {
          x: "3",
          y: "3",
          width: "18",
          height: "18",
          "stroke-opacity": "0.22",
          "stroke-dasharray": "2 2",
        },
      });
    }
    svg.createSvg("path", { attr: { d: item.svgPath } });
    btn.addEventListener("click", () => {
      opts.onApplyPreset(item.preset);
      opts.close();
    });
  }

  panelEl.createDiv({ cls: "os-pop-divider" });

  // Border style strip
  const styleRow = panelEl.createDiv({ cls: "os-border-style-row" });
  for (const st of BORDER_STYLES) {
    const active = opts.borderStyle === st;
    const btn = styleRow.createEl("button", {
      cls: active
        ? "clickable-icon os-border-style-btn is-selected"
        : "clickable-icon os-border-style-btn",
      attr: {
        type: "button",
        "aria-label": t(BORDER_STYLE_KEYS[st]),
        "aria-pressed": String(active),
      },
    });
    btn.createSpan({ cls: `os-border-sample os-border-sample-${st}` });
    btn.addEventListener("click", () => {
      opts.onSelectStyle(st);
      styleRow
        .querySelectorAll(".os-border-style-btn")
        .forEach((b) => {
          const isThis = b === btn;
          b.toggleClass("is-selected", isThis);
          b.setAttribute("aria-pressed", String(isThis));
        });
    });
  }

  panelEl.createDiv({ cls: "os-pop-divider" });

  // Inline border color picker (updates border color without closing)
  const colorWrap = panelEl.createDiv({ cls: "os-border-color-wrap" });
  buildColorPickerContent(colorWrap, {
    currentColor: opts.borderColor,
    recentColors: opts.recentColors,
    onPick: (c) => {
      opts.onSelectColor(c);
      colorWrap.empty();
      buildColorPickerContent(colorWrap, {
        currentColor: c,
        recentColors: opts.recentColors,
        onPick: opts.onSelectColor,
        onSaveRecent: opts.onSaveRecent,
        close: () => {
          // Keep border popover open so user can pick placement next
        },
      });
    },
    onSaveRecent: opts.onSaveRecent,
    close: () => {
      // Keep border popover open so user can click a placement preset next
    },
  });
}

export function buildMergeMenuContent(
  panelEl: HTMLElement,
  opts: {
    canMergeAll: boolean;
    canMergeH: boolean;
    canMergeV: boolean;
    canUnmerge: boolean;
    onMerge: (mode: MergeMode) => void;
    onUnmerge: () => void;
    close: () => void;
  },
): void {
  const addItem = (
    label: string,
    enabled: boolean,
    onClick: () => void,
  ): void => {
    const btn = panelEl.createEl("button", {
      cls: "os-pop-item",
      text: label,
      attr: { type: "button", role: "menuitem" },
    });
    btn.disabled = !enabled;
    btn.addEventListener("click", () => {
      if (!enabled) return;
      onClick();
      opts.close();
    });
  };

  addItem(t("tb.mergeAll"), opts.canMergeAll, () => opts.onMerge("all"));
  addItem(t("tb.mergeH"), opts.canMergeH, () => opts.onMerge("horizontal"));
  addItem(t("tb.mergeV"), opts.canMergeV, () => opts.onMerge("vertical"));
  panelEl.createDiv({ cls: "os-pop-divider" });
  addItem(t("tb.unmerge"), opts.canUnmerge, () => opts.onUnmerge());
}

export const FONT_SIZE_PRESETS = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 36];

export const FONT_FAMILY_CHOICES = [
  "Inter",
  "Arial",
  "Verdana",
  "Georgia",
  "Times New Roman",
  "Courier New",
];

const VALIGN_SVG_PATHS: Record<CellVAlign, string> = {
  top: "M4 5h16M12 9v10M8 13l4-4 4 4",
  middle: "M4 12h16M12 3v5M9 5l3 3 3-3M12 21v-5M9 19l3-3 3 3",
  bottom: "M4 19h16M12 5v10M8 11l4 4 4-4",
};

export function renderVAlignIcon(container: HTMLElement, vAlign: CellVAlign): void {
  container.empty();
  const svg = container.createSvg("svg", {
    attr: {
      viewBox: "0 0 24 24",
      width: "16",
      height: "16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
  });
  svg.createSvg("path", { attr: { d: VALIGN_SVG_PATHS[vAlign] } });
}

export function buildVAlignMenuContent(
  panelEl: HTMLElement,
  currentVAlign: CellVAlign | undefined,
  onPick: (vAlign: CellVAlign) => void,
  close: () => void,
): void {
  const items: Array<{ value: CellVAlign; labelKey: TranslationKey }> = [
    { value: "top", labelKey: "tb.vAlignT" },
    { value: "middle", labelKey: "tb.vAlignM" },
    { value: "bottom", labelKey: "tb.vAlignB" },
  ];
  const effective = currentVAlign ?? "middle";
  for (const item of items) {
    const active = effective === item.value;
    const btn = panelEl.createEl("button", {
      cls: active ? "os-pop-item is-selected" : "os-pop-item",
      attr: { type: "button", role: "menuitem" },
    });
    const left = btn.createSpan({ cls: "os-pop-item-lead" });
    const icon = left.createSpan({ cls: "os-tb-icon", attr: { "aria-hidden": "true" } });
    renderVAlignIcon(icon, item.value);
    left.createSpan({ text: t(item.labelKey) });
    if (active) {
      const chk = btn.createSpan({ cls: "os-pop-check", attr: { "aria-hidden": "true" } });
      setIcon(chk, "check");
    }
    btn.addEventListener("click", () => {
      onPick(item.value);
      close();
    });
  }
}

export function buildFontFamilyMenuContent(
  panelEl: HTMLElement,
  currentFont: string | undefined,
  onPick: (font: string | undefined) => void,
  close: () => void,
): void {
  const addItem = (label: string, value: string | undefined): void => {
    const active =
      value === undefined
        ? currentFont === undefined
        : currentFont?.toLowerCase() === value.toLowerCase();
    const btn = panelEl.createEl("button", {
      cls: active ? "os-pop-item os-font-preview-item is-selected" : "os-pop-item os-font-preview-item",
      attr: { type: "button", role: "menuitem" },
    });
    if (value) {
      btn.setCssProps({ "--os-font-family": fontFamilyToCss(value) });
    }
    btn.createSpan({ text: label });
    if (active) {
      const chk = btn.createSpan({ cls: "os-pop-check", attr: { "aria-hidden": "true" } });
      setIcon(chk, "check");
    }
    btn.addEventListener("click", () => {
      onPick(value);
      close();
    });
  };

  addItem(t("fmt.default"), undefined);
  panelEl.createDiv({ cls: "os-pop-divider" });
  addItem(t("font.sans"), "sans");
  addItem(t("font.serif"), "serif");
  addItem(t("font.mono"), "mono");
  panelEl.createDiv({ cls: "os-pop-divider" });
  for (const family of FONT_FAMILY_CHOICES) {
    addItem(family, family);
  }
  panelEl.createDiv({ cls: "os-pop-divider" });

  const customRow = panelEl.createDiv({ cls: "os-custom-color-row" });
  const input = customRow.createEl("input", {
    type: "text",
    cls: "os-color-hex-input",
    attr: {
      placeholder: t("font.customPh"),
      "aria-label": t("tb.font"),
      maxlength: "64",
      spellcheck: "false",
    },
  });
  if (
    currentFont &&
    currentFont !== "sans" &&
    currentFont !== "serif" &&
    currentFont !== "mono" &&
    !FONT_FAMILY_CHOICES.some((f) => f.toLowerCase() === currentFont.toLowerCase())
  ) {
    input.value = currentFont;
  }

  const applyCustom = (): void => {
    const clean = sanitizeFontFamily(input.value);
    if (!clean) return;
    onPick(clean);
    close();
  };

  input.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter") {
      evt.preventDefault();
      applyCustom();
    }
  });

  const applyBtn = customRow.createEl("button", {
    cls: "os-custom-color-apply",
    text: t("clr.apply"),
    attr: { type: "button" },
  });
  applyBtn.addEventListener("click", applyCustom);
}

export function buildFontSizeMenuContent(
  panelEl: HTMLElement,
  currentSize: number | undefined,
  onPick: (size: number | undefined) => void,
  close: () => void,
): void {
  const addItem = (label: string, value: number | undefined): void => {
    const active = currentSize === value;
    const btn = panelEl.createEl("button", {
      cls: active ? "os-pop-item is-selected" : "os-pop-item",
      attr: { type: "button", role: "menuitem" },
    });
    btn.createSpan({ text: label });
    if (active) {
      const chk = btn.createSpan({
        cls: "os-pop-check",
        attr: { "aria-hidden": "true" },
      });
      setIcon(chk, "check");
    }
    btn.addEventListener("click", () => {
      onPick(value);
      close();
    });
  };

  addItem(t("fmt.default"), undefined);
  panelEl.createDiv({ cls: "os-pop-divider" });
  for (const sz of FONT_SIZE_PRESETS) {
    addItem(`${sz} px`, sz);
  }
}

export function buildFormatMenuContent(
  panelEl: HTMLElement,
  store: WorkbookStore,
  defaultCurrency: string,
  defaultDecimals: number,
  customCurrencies: CustomCurrencyDef[],
  close: () => void,
): void {
  const active = store.getActiveCell();
  const curFmt = store.getCellData(active.row, active.col)?.s?.format;
  const curType = curFmt?.type ?? "auto";
  const curCurrency = curFmt?.currency?.toUpperCase();

  const setFmt = (format: CellFormat | undefined): void => {
    store.updateRangeStyle((s) => {
      const next = { ...(s ?? {}) };
      if (format) next.format = format;
      else delete next.format;
      return next;
    });
    close();
  };

  const addItem = (
    label: string,
    checked: boolean,
    onClick: () => void,
  ): void => {
    const btn = panelEl.createEl("button", {
      cls: checked ? "os-pop-item is-selected" : "os-pop-item",
      attr: { type: "button", role: "menuitem" },
    });
    btn.createSpan({ text: label });
    if (checked) {
      const chk = btn.createSpan({
        cls: "os-pop-check",
        attr: { "aria-hidden": "true" },
      });
      setIcon(chk, "check");
    }
    btn.addEventListener("click", onClick);
  };

  addItem(t("fmt.auto"), curType === "auto", () => setFmt(undefined));
  addItem(t("fmt.num"), curType === "number", () =>
    setFmt({ type: "number", decimals: defaultDecimals }),
  );
  addItem(
    t("fmt.curr", { code: defaultCurrency }),
    curType === "currency" && (!curCurrency || curCurrency === defaultCurrency),
    () =>
      setFmt({
        type: "currency",
        currency: defaultCurrency,
        decimals: defaultDecimals,
      }),
  );

  for (const cc of customCurrencies) {
    if (cc.code.toUpperCase() === defaultCurrency) continue;
    addItem(
      `${cc.code} (${cc.symbol})`,
      curType === "currency" && curCurrency === cc.code.toUpperCase(),
      () =>
        setFmt({
          type: "currency",
          currency: cc.code,
          decimals: cc.decimals,
        }),
    );
  }

  addItem(t("fmt.pct"), curType === "percent", () =>
    setFmt({ type: "percent", decimals: 1 }),
  );
  addItem(t("fmt.date"), curType === "date", () => setFmt({ type: "date" }));
  addItem(t("fmt.text"), curType === "text", () => setFmt({ type: "text" }));

  panelEl.createDiv({ cls: "os-pop-divider" });

  addItem(t("fmt.incDec"), false, () => {
    store.updateRangeStyle((s) => {
      const base = s?.format ?? { type: "number", decimals: defaultDecimals };
      const dec = Math.min(6, (base.decimals ?? defaultDecimals) + 1);
      return { ...(s ?? {}), format: { ...base, decimals: dec } };
    });
    close();
  });
  addItem(t("fmt.decDec"), false, () => {
    store.updateRangeStyle((s) => {
      const base = s?.format ?? { type: "number", decimals: defaultDecimals };
      const dec = Math.max(0, (base.decimals ?? defaultDecimals) - 1);
      return { ...(s ?? {}), format: { ...base, decimals: dec } };
    });
    close();
  });
}
