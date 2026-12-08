import { setIcon } from "obsidian";
import type { CustomCurrencyDef } from "../format/formatter";
import {
  BORDER_STYLES,
  HEX_COLOR_RE,
  isSemanticColor,
  SEMANTIC_COLORS,
  type BorderStyleKind,
  type CellFormat,
  type ColorValue,
  type SemanticColor,
} from "../model/types";
import type { BorderPreset, WorkbookStore } from "../state/store";

export const SEMANTIC_COLOR_LABELS: Record<SemanticColor, string> = {
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  cyan: "Cyan",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  muted: "Muted",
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
      "aria-label": "Default color",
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
        "aria-label": SEMANTIC_COLOR_LABELS[color],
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
    attr: { "aria-label": "Custom color wheel" },
  });
  wheelInput.value = initialHex;

  const hexInput = customRow.createEl("input", {
    type: "text",
    cls: "os-color-hex-input",
    attr: {
      "aria-label": "Hex color",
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
    text: "Apply",
    attr: { type: "button" },
  });
  applyBtn.addEventListener("click", applyCustom);
}

const BORDER_PRESETS: Array<{ preset: BorderPreset; label: string; svgPath: string }> = [
  { preset: "all", label: "All borders", svgPath: "M3 3h18v18H3zM3 12h18M12 3v18" },
  { preset: "inner", label: "Inner borders", svgPath: "M3 12h18M12 3v18" },
  { preset: "horizontal", label: "Horizontal borders", svgPath: "M3 12h18" },
  { preset: "vertical", label: "Vertical borders", svgPath: "M12 3v18" },
  { preset: "outer", label: "Outer borders", svgPath: "M3 3h18v18H3z" },
  { preset: "left", label: "Left border", svgPath: "M3 3v18" },
  { preset: "top", label: "Top border", svgPath: "M3 3h18" },
  { preset: "right", label: "Right border", svgPath: "M21 3v18" },
  { preset: "bottom", label: "Bottom border", svgPath: "M3 21h18" },
  { preset: "clear", label: "Clear borders", svgPath: "M4 4l16 16M20 4L4 20" },
];

const BORDER_STYLE_LABELS: Record<BorderStyleKind, string> = {
  thin: "Thin",
  medium: "Medium",
  dashed: "Dashed",
  dotted: "Dotted",
  double: "Double",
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
      attr: { type: "button", "aria-label": item.label },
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
        "aria-label": BORDER_STYLE_LABELS[st],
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

export const FONT_SIZE_PRESETS = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 36];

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

  addItem("Default", undefined);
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

  addItem("Automatic", curType === "auto", () => setFmt(undefined));
  addItem("Number", curType === "number", () =>
    setFmt({ type: "number", decimals: defaultDecimals }),
  );
  addItem(
    `Currency (${defaultCurrency})`,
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

  addItem("Percent", curType === "percent", () =>
    setFmt({ type: "percent", decimals: 1 }),
  );
  addItem("Date", curType === "date", () => setFmt({ type: "date" }));
  addItem("Plain text", curType === "text", () => setFmt({ type: "text" }));

  panelEl.createDiv({ cls: "os-pop-divider" });

  addItem("Increase decimal places", false, () => {
    store.updateRangeStyle((s) => {
      const base = s?.format ?? { type: "number", decimals: defaultDecimals };
      const dec = Math.min(6, (base.decimals ?? defaultDecimals) + 1);
      return { ...(s ?? {}), format: { ...base, decimals: dec } };
    });
    close();
  });
  addItem("Decrease decimal places", false, () => {
    store.updateRangeStyle((s) => {
      const base = s?.format ?? { type: "number", decimals: defaultDecimals };
      const dec = Math.max(0, (base.decimals ?? defaultDecimals) - 1);
      return { ...(s ?? {}), format: { ...base, decimals: dec } };
    });
    close();
  });
}
