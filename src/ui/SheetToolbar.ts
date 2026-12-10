import { Component, setIcon } from "obsidian";
import {
  resolveEffectiveFormat,
  type CustomCurrencyDef,
} from "../format/formatter";
import { t, type TranslationKey } from "../i18n/index";
import { getColumnMeta } from "../model/document";
import type {
  BorderStyleKind,
  CellAlign,
  CellVAlign,
  ColorValue,
  TextOverflowMode,
} from "../model/types";
import type { MergeMode, WorkbookStore } from "../state/store";
import { insertAutoSum } from "./menus";
import {
  buildBorderPickerContent,
  buildColorPickerContent,
  // buildFontFamilyMenuContent, // Font selector deferred
  buildFontSizeMenuContent,
  buildFormatMenuContent,
  buildMergeMenuContent,
  buildVAlignMenuContent,
  colorValueToCssVar,
  renderVAlignIcon,
} from "./pickers";
import type { PopoverManager } from "./Popover";
import type { VirtualGrid } from "./VirtualGrid";

export interface ToolbarCallbacks {
  getDefaultCurrency: () => string;
  getDefaultDecimals: () => number;
  getCustomCurrencies: () => CustomCurrencyDef[];
  getRecentColors: () => string[];
  onSaveRecentColor: (hex: string) => void;
  onMerge: (mode: MergeMode) => void;
  isLocalizedFormulas?: () => boolean;
}

const OVERFLOW_CYCLE: TextOverflowMode[] = ["overflow", "wrap", "clip"];

const OVERFLOW_META: Record<
  TextOverflowMode,
  { icon: string; labelKey: TranslationKey }
> = {
  overflow: { icon: "arrow-right-from-line", labelKey: "tb.wrap.over" },
  wrap: { icon: "wrap-text", labelKey: "tb.wrap.wrap" },
  clip: { icon: "scissors", labelKey: "tb.wrap.clip" },
};

const FORMAT_ICONS: Record<string, string> = {
  auto: "sparkles",
  number: "hash",
  currency: "coins",
  percent: "percent",
  date: "calendar",
  text: "type",
};

export class SheetToolbar extends Component {
  private barEl: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private boldBtn!: HTMLButtonElement;
  private italicBtn!: HTMLButtonElement;
  private strikeBtn!: HTMLButtonElement;
  // Font selector deferred:
  // private fontBtn!: HTMLButtonElement;
  // private fontLabelEl!: HTMLElement;
  private fontSizeBtn!: HTMLButtonElement;
  private fontSizeLabelEl!: HTMLElement;
  private fgBtn!: HTMLButtonElement;
  private fgBarEl!: HTMLElement;
  private bgBtn!: HTMLButtonElement;
  private bgBarEl!: HTMLElement;
  private borderBtn!: HTMLButtonElement;
  private mergeBtn!: HTMLButtonElement;
  private mergeMenuBtn!: HTMLButtonElement;
  private alignBtns = new Map<CellAlign, HTMLButtonElement>();
  private vAlignBtn!: HTMLButtonElement;
  private vAlignIconEl!: HTMLElement;
  private formatBtn!: HTMLButtonElement;
  private formatIconEl!: HTMLElement;
  private formatLabelEl!: HTMLElement;
  private lastFormatIcon = "";
  private overflowBtn!: HTMLButtonElement;
  private overflowIconEl!: HTMLElement;
  private zoomOutBtn!: HTMLButtonElement;
  private zoomResetBtn!: HTMLButtonElement;
  private zoomLabelEl!: HTMLElement;
  private zoomInBtn!: HTMLButtonElement;

  private activeBorderStyle: BorderStyleKind = "thin";
  private activeBorderColor: ColorValue | undefined = undefined;

  constructor(
    containerEl: HTMLElement,
    private readonly store: WorkbookStore,
    private readonly grid: VirtualGrid,
    private readonly popovers: PopoverManager,
    private readonly callbacks: ToolbarCallbacks,
  ) {
    super();
    const labelId = `os-toolbar-label-${Math.random().toString(36).slice(2, 8)}`;
    containerEl.createSpan({
      cls: "os-sr-only",
      text: t("tb.aria"),
      attr: { id: labelId },
    });
    this.barEl = containerEl.createDiv({
      cls: "os-toolbar",
      attr: {
        role: "toolbar",
        focusgroup: "toolbar wrap",
        "aria-labelledby": labelId,
      },
    });
  }

  override onload(): void {
    this.buildControls();
    this.installRovingTabindexFallback();
    this.syncState();

    const unsub = this.store.subscribe(() => {
      this.syncState();
    });
    this.register(unsub);
  }

  private buildControls(): void {
    const historyGroup = this.makeGroup(t("tb.grp.hist"));
    this.undoBtn = this.makeIconBtn(historyGroup, "undo-2", t("tb.undo"), () => {
      if (this.undoBtn.getAttribute("aria-disabled") === "true") return;
      this.store.undo();
      this.grid.focus();
    });
    this.redoBtn = this.makeIconBtn(historyGroup, "redo-2", t("tb.redo"), () => {
      if (this.redoBtn.getAttribute("aria-disabled") === "true") return;
      this.store.redo();
      this.grid.focus();
    });

    this.addDivider();

    const textGroup = this.makeGroup(t("tb.grp.text"));
    this.boldBtn = this.makeToggleBtn(textGroup, "bold", t("tb.bold"), () => {
      this.toggleFlag("bold");
    });
    this.italicBtn = this.makeToggleBtn(textGroup, "italic", t("tb.italic"), () => {
      this.toggleFlag("italic");
    });
    this.strikeBtn = this.makeToggleBtn(
      textGroup,
      "strikethrough",
      t("tb.strike"),
      () => this.toggleFlag("strike"),
      "os-tb-secondary",
    );

    /* Font family dropdown (deferred — uncomment with fontBtn/buildFontFamilyMenuContent to re-enable)
    this.fontBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-format-btn os-tb-secondary",
      attr: {
        type: "button",
        "aria-label": t("tb.font"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    this.fontLabelEl = this.fontBtn.createSpan({
      cls: "os-tb-format-label os-tb-font-label",
      text: t("tb.fontShort"),
    });
    const fontChev = this.fontBtn.createSpan({
      cls: "os-tb-chevron",
      attr: { "aria-hidden": "true" },
    });
    setIcon(fontChev, "chevron-down");
    this.registerDomEvent(this.fontBtn, "click", () => {
      const active = this.store.getActiveCell();
      const curFont = this.store.getCellData(active.row, active.col)?.s?.fontFamily;
      this.popovers.toggle(
        "font-family",
        this.fontBtn,
        (panel, close) => {
          buildFontFamilyMenuContent(
            panel,
            curFont,
            (nextFont) => {
              this.store.updateRangeStyle((s) => {
                const next = { ...(s ?? {}) };
                if (nextFont) next.fontFamily = nextFont;
                else delete next.fontFamily;
                return next;
              });
              this.grid.focus();
            },
            close,
          );
        },
        { role: "menu", label: t("tb.font") },
      );
    });
    */

    // Font size toggle dropdown
    this.fontSizeBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-format-btn os-tb-secondary",
      attr: {
        type: "button",
        "aria-label": t("tb.fontSize"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    this.fontSizeLabelEl = this.fontSizeBtn.createSpan({
      cls: "os-tb-format-label",
      text: "14",
    });
    const szChev = this.fontSizeBtn.createSpan({
      cls: "os-tb-chevron",
      attr: { "aria-hidden": "true" },
    });
    setIcon(szChev, "chevron-down");
    this.registerDomEvent(this.fontSizeBtn, "click", () => {
      const active = this.store.getActiveCell();
      const curSize = this.store.getCellData(active.row, active.col)?.s?.fontSize;
      this.popovers.toggle(
        "font-size",
        this.fontSizeBtn,
        (panel, close) => {
          buildFontSizeMenuContent(
            panel,
            curSize,
            (nextSize) => {
              this.store.updateRangeStyle((s) => {
                const next = { ...(s ?? {}) };
                if (nextSize !== undefined) next.fontSize = nextSize;
                else delete next.fontSize;
                return next;
              });
              this.grid.focus();
            },
            close,
          );
        },
        { role: "menu", label: t("tb.fontSize") },
      );
    });

    // Text color button with active color bar
    this.fgBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-color-btn",
      attr: {
        type: "button",
        "aria-label": t("tb.fg"),
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    const fgIcon = this.fgBtn.createSpan({
      cls: "os-tb-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(fgIcon, "type");
    this.fgBarEl = this.fgBtn.createSpan({
      cls: "os-color-bar",
      attr: { "aria-hidden": "true" },
    });
    this.registerDomEvent(this.fgBtn, "click", () => {
      const active = this.store.getActiveCell();
      const curFg = this.store.getCellData(active.row, active.col)?.s?.fg;
      this.popovers.toggle(
        "fg-color",
        this.fgBtn,
        (panel, close) => {
          buildColorPickerContent(panel, {
            currentColor: curFg,
            recentColors: this.callbacks.getRecentColors(),
            onSaveRecent: this.callbacks.onSaveRecentColor,
            onPick: (color) => {
              this.store.updateRangeStyle((s) => {
                const next = { ...(s ?? {}) };
                if (color) next.fg = color;
                else delete next.fg;
                return next;
              });
              this.grid.focus();
            },
            close,
          });
        },
        { role: "group", label: t("tb.fg") },
      );
    });

    // Background fill color button with active color bar
    this.bgBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-color-btn",
      attr: {
        type: "button",
        "aria-label": t("tb.bg"),
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    const bgIcon = this.bgBtn.createSpan({
      cls: "os-tb-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(bgIcon, "paint-bucket");
    this.bgBarEl = this.bgBtn.createSpan({
      cls: "os-color-bar",
      attr: { "aria-hidden": "true" },
    });
    this.registerDomEvent(this.bgBtn, "click", () => {
      const active = this.store.getActiveCell();
      const curBg = this.store.getCellData(active.row, active.col)?.s?.bg;
      this.popovers.toggle(
        "bg-color",
        this.bgBtn,
        (panel, close) => {
          buildColorPickerContent(panel, {
            currentColor: curBg,
            recentColors: this.callbacks.getRecentColors(),
            onSaveRecent: this.callbacks.onSaveRecentColor,
            onPick: (color) => {
              this.store.updateRangeStyle((s) => {
                const next = { ...(s ?? {}) };
                if (color) next.bg = color;
                else delete next.bg;
                return next;
              });
              this.grid.focus();
            },
            close,
          });
        },
        { role: "group", label: t("tb.bg") },
      );
    });

    // Cell borders button (crisp inline Lucide-matched 2x2 border grid SVG)
    this.borderBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn",
      attr: {
        type: "button",
        "aria-label": t("tb.borders"),
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    const borderIcon = this.borderBtn.createSpan({
      cls: "os-tb-icon",
      attr: { "aria-hidden": "true" },
    });
    const borderSvg = borderIcon.createSvg("svg", {
      attr: {
        viewBox: "0 0 24 24",
        width: "16",
        height: "16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      },
    });
    borderSvg.createSvg("rect", { attr: { x: "3", y: "3", width: "18", height: "18", rx: "2" } });
    borderSvg.createSvg("path", { attr: { d: "M3 12h18M12 3v18" } });
    this.registerDomEvent(this.borderBtn, "click", () => {
      this.popovers.toggle(
        "borders",
        this.borderBtn,
        (panel, close) => {
          buildBorderPickerContent(panel, {
            borderStyle: this.activeBorderStyle,
            borderColor: this.activeBorderColor,
            recentColors: this.callbacks.getRecentColors(),
            onSelectStyle: (st) => {
              this.activeBorderStyle = st;
            },
            onSelectColor: (c) => {
              this.activeBorderColor = c;
            },
            onSaveRecent: this.callbacks.onSaveRecentColor,
            onApplyPreset: (preset) => {
              this.store.applyRangeBorders(
                preset,
                this.activeBorderStyle,
                this.activeBorderColor,
              );
              this.grid.focus();
            },
            close,
          });
        },
        { role: "group", label: t("tb.borders") },
      );
    });

    // Dual merge / unmerge cells split button + dropdown options arrow
    const mergeSplit = textGroup.createDiv({ cls: "os-tb-split os-tb-secondary" });
    this.mergeBtn = mergeSplit.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-split-main",
      attr: {
        type: "button",
        "aria-label": t("tb.merge"),
        "aria-pressed": "false",
        "data-tooltip-position": "bottom",
      },
    });
    const mergeIcon = this.mergeBtn.createSpan({
      cls: "os-tb-icon",
      attr: { "aria-hidden": "true" },
    });
    const mergeSvg = mergeIcon.createSvg("svg", {
      attr: {
        viewBox: "0 0 24 24",
        width: "16",
        height: "16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      },
    });
    mergeSvg.createSvg("rect", { attr: { x: "3", y: "4", width: "18", height: "16", rx: "2" } });
    mergeSvg.createSvg("path", { attr: { d: "M7 12h4m0 0-2-2m2 2-2 2M17 12h-4m0 0 2-2m-2 2 2 2" } });

    const runMerge = (mode: MergeMode) => this.callbacks.onMerge(mode);

    this.registerDomEvent(this.mergeBtn, "click", () => {
      if (this.store.hasMergeInRange()) {
        this.store.unmergeRange();
        this.grid.focus();
      } else {
        runMerge("all");
      }
    });

    this.mergeMenuBtn = mergeSplit.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-split-caret",
      attr: {
        type: "button",
        "aria-label": t("tb.merge"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    const mergeChevron = this.mergeMenuBtn.createSpan({
      cls: "os-tb-chevron",
      attr: { "aria-hidden": "true" },
    });
    setIcon(mergeChevron, "chevron-down");

    this.registerDomEvent(this.mergeMenuBtn, "click", () => {
      const sel = this.store.getSelection();
      this.popovers.toggle(
        "merge",
        this.mergeMenuBtn,
        (panel, close) => {
          buildMergeMenuContent(panel, {
            canMergeAll: sel.start.row !== sel.end.row || sel.start.col !== sel.end.col,
            canMergeH: sel.start.col !== sel.end.col,
            canMergeV: sel.start.row !== sel.end.row,
            canUnmerge: this.store.hasMergeInRange(),
            onMerge: runMerge,
            onUnmerge: () => {
              this.store.unmergeRange();
              this.grid.focus();
            },
            close,
          });
        },
        { role: "menu", label: t("tb.merge") },
      );
    });

    this.addDivider("os-tb-secondary");

    const alignGroup = this.makeGroup(t("tb.grp.align"), "os-tb-secondary");
    this.alignBtns.set(
      "left",
      this.makeToggleBtn(alignGroup, "align-left", t("tb.alignL"), () =>
        this.setAlign("left"),
      ),
    );
    this.alignBtns.set(
      "center",
      this.makeToggleBtn(alignGroup, "align-center", t("tb.alignC"), () =>
        this.setAlign("center"),
      ),
    );
    this.alignBtns.set(
      "right",
      this.makeToggleBtn(alignGroup, "align-right", t("tb.alignR"), () =>
        this.setAlign("right"),
      ),
    );

    // Vertical alignment dropdown
    this.vAlignBtn = alignGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn",
      attr: {
        type: "button",
        "aria-label": t("tb.vAlign"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    this.vAlignIconEl = this.vAlignBtn.createSpan({
      cls: "os-tb-icon",
      attr: { "aria-hidden": "true" },
    });
    renderVAlignIcon(this.vAlignIconEl, "middle");
    this.registerDomEvent(this.vAlignBtn, "click", () => {
      const active = this.store.getActiveCell();
      const curVAlign = this.store.getCellData(active.row, active.col)?.s?.vAlign;
      this.popovers.toggle(
        "valign",
        this.vAlignBtn,
        (panel, close) => {
          buildVAlignMenuContent(
            panel,
            curVAlign,
            (nextVAlign: CellVAlign) => {
              this.store.updateRangeStyle((s) => ({ ...(s ?? {}), vAlign: nextVAlign }));
              this.grid.focus();
            },
            close,
          );
        },
        { role: "menu", label: t("tb.vAlign") },
      );
    });

    this.addDivider();

    const formatGroup = this.makeGroup(t("tb.grp.fmt"));
    this.formatBtn = formatGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-format-btn os-tb-type-btn",
      attr: {
        type: "button",
        "aria-label": t("tb.cellType"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    this.formatBtn.createSpan({
      cls: "os-tb-type-tag",
      text: t("tb.typeShort"),
      attr: { "aria-hidden": "true" },
    });
    this.formatIconEl = this.formatBtn.createSpan({
      cls: "os-tb-icon os-tb-type-icon",
      attr: { "aria-hidden": "true" },
    });
    this.formatLabelEl = this.formatBtn.createSpan({
      cls: "os-tb-format-label",
      text: t("tb.auto"),
    });
    const chevron = this.formatBtn.createSpan({
      cls: "os-tb-chevron",
      attr: { "aria-hidden": "true" },
    });
    setIcon(chevron, "chevron-down");
    this.registerDomEvent(this.formatBtn, "click", () => {
      this.popovers.toggle(
        "format",
        this.formatBtn,
        (panel, close) => {
          buildFormatMenuContent(
            panel,
            this.store,
            this.callbacks.getDefaultCurrency(),
            this.callbacks.getDefaultDecimals(),
            this.callbacks.getCustomCurrencies(),
            () => {
              close();
              this.grid.focus();
            },
          );
        },
        { role: "menu", label: t("tb.cellType") },
      );
    });

    // Decrease & Increase decimal places icon buttons right beside format selector
    const addDecimalBtn = (delta: -1 | 1, label: string): void => {
      const btn = formatGroup.createEl("button", {
        cls: "clickable-icon os-tb-btn os-tb-secondary",
        attr: {
          type: "button",
          "aria-label": label,
          "data-tooltip-position": "bottom",
        },
      });
      const iconEl = btn.createSpan({
        cls: "os-tb-icon",
        attr: { "aria-hidden": "true" },
      });
      const svg = iconEl.createSvg("svg", {
        attr: {
          viewBox: "0 0 24 24",
          width: "16",
          height: "16",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
      });
      if (delta < 0) {
        svg.createSvg("circle", { attr: { cx: "6.5", cy: "11", r: "1", fill: "currentColor" } });
        svg.createSvg("rect", { attr: { x: "11", y: "4", width: "6", height: "8", rx: "3" } });
        svg.createSvg("path", { attr: { d: "M17 17H7m0 0 3-3m-3 3 3 3" } });
      } else {
        svg.createSvg("circle", { attr: { cx: "4.5", cy: "11", r: "1", fill: "currentColor" } });
        svg.createSvg("rect", { attr: { x: "8", y: "4", width: "5", height: "8", rx: "2.5" } });
        svg.createSvg("rect", { attr: { x: "15.5", y: "4", width: "5", height: "8", rx: "2.5" } });
        svg.createSvg("path", { attr: { d: "M7 17h10m0 0-3-3m3 3-3 3" } });
      }
      this.registerDomEvent(btn, "click", () => {
        const defaultDec = this.callbacks.getDefaultDecimals();
        this.store.updateRangeStyle((s) => {
          const base = s?.format ?? { type: "number", decimals: defaultDec };
          const cur = base.decimals ?? defaultDec;
          const next = delta < 0 ? Math.max(0, cur - 1) : Math.min(6, cur + 1);
          return { ...(s ?? {}), format: { ...base, decimals: next } };
        });
        this.grid.focus();
      });
    };
    addDecimalBtn(-1, t("fmt.decDec"));
    addDecimalBtn(1, t("fmt.incDec"));

    // 3-state wrap/overflow cycle button
    this.overflowBtn = formatGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn",
      attr: {
        type: "button",
        "aria-label": t(OVERFLOW_META.overflow.labelKey),
        "data-tooltip-position": "bottom",
      },
    });
    this.overflowIconEl = this.overflowBtn.createSpan({
      cls: "os-tb-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(this.overflowIconEl, OVERFLOW_META.overflow.icon);
    this.registerDomEvent(this.overflowBtn, "click", () => {
      this.cycleOverflowMode();
    });

    this.makeIconBtn(formatGroup, "sigma", t("tb.autoSum"), () => {
      insertAutoSum(
        this.store,
        this.grid,
        this.callbacks.isLocalizedFormulas?.() ?? false,
      );
    });

    this.barEl.createSpan({ cls: "os-tb-spacer os-tb-secondary" });

    const zoomGroup = this.makeGroup(t("tb.grp.zoom"), "os-tb-secondary os-tb-zoom-group");
    this.zoomOutBtn = this.makeIconBtn(zoomGroup, "minus", t("tb.zoomOut"), () => {
      this.grid.stepZoom(-1);
    });
    this.zoomResetBtn = zoomGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-format-btn os-tb-zoom-btn",
      attr: {
        type: "button",
        "aria-label": t("tb.zoomReset"),
        "data-tooltip-position": "bottom",
      },
    });
    this.zoomLabelEl = this.zoomResetBtn.createSpan({
      cls: "os-tb-format-label os-tb-zoom-label",
      text: "100%",
    });
    this.registerDomEvent(this.zoomResetBtn, "click", () => {
      this.grid.resetZoom();
    });
    this.zoomInBtn = this.makeIconBtn(zoomGroup, "plus", t("tb.zoomIn"), () => {
      this.grid.stepZoom(1);
    });
    this.syncZoom(this.grid.getZoom());
  }

  syncZoom(zoom: number): void {
    const pct = Math.round(zoom * 100);
    this.zoomLabelEl.setText(`${pct}%`);
    this.zoomResetBtn.toggleClass("is-active", pct !== 100);
    this.zoomOutBtn.setAttribute("aria-disabled", String(pct <= 50));
    this.zoomInBtn.setAttribute("aria-disabled", String(pct >= 200));
  }

  private makeGroup(label: string, extraCls?: string): HTMLElement {
    const id = `os-grp-${Math.random().toString(36).slice(2, 8)}`;
    this.barEl.createSpan({ cls: "os-sr-only", text: label, attr: { id } });
    return this.barEl.createDiv({
      cls: extraCls ? `os-tb-group ${extraCls}` : "os-tb-group",
      attr: { role: "group", "aria-labelledby": id },
    });
  }

  private makeIconBtn(
    parent: HTMLElement,
    icon: string,
    label: string,
    onClick: (evt: MouseEvent) => void,
    extraCls?: string,
  ): HTMLButtonElement {
    const btn = parent.createEl("button", {
      cls: extraCls ? `clickable-icon os-tb-btn ${extraCls}` : "clickable-icon os-tb-btn",
      attr: {
        type: "button",
        "aria-label": label,
        "data-tooltip-position": "bottom",
      },
    });
    const iconSpan = btn.createSpan({
      cls: "os-tb-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconSpan, icon);
    this.registerDomEvent(btn, "click", onClick);
    return btn;
  }

  private makeToggleBtn(
    parent: HTMLElement,
    icon: string,
    label: string,
    onClick: (evt: MouseEvent) => void,
    extraCls?: string,
  ): HTMLButtonElement {
    const btn = this.makeIconBtn(parent, icon, label, onClick, extraCls);
    btn.setAttribute("aria-pressed", "false");
    return btn;
  }

  private addDivider(extraCls?: string): void {
    this.barEl.createSpan({
      cls: extraCls ? `os-tb-divider ${extraCls}` : "os-tb-divider",
      attr: { role: "separator", "aria-orientation": "vertical" },
    });
  }

  private toggleFlag(flag: "bold" | "italic" | "strike"): void {
    const active = this.store.getActiveCell();
    const cur = this.store.getCellData(active.row, active.col)?.s?.[flag] ?? false;
    this.store.updateRangeStyle((s) => ({ ...(s ?? {}), [flag]: !cur }));
    this.grid.focus();
  }

  private setAlign(align: CellAlign): void {
    this.store.updateRangeStyle((s) => ({ ...(s ?? {}), align }));
    this.grid.focus();
  }

  private cycleOverflowMode(): void {
    const active = this.store.getActiveCell();
    const cur: TextOverflowMode =
      this.store.getCellData(active.row, active.col)?.s?.overflow ?? "overflow";
    const nextIdx = (OVERFLOW_CYCLE.indexOf(cur) + 1) % OVERFLOW_CYCLE.length;
    const next = OVERFLOW_CYCLE[nextIdx] ?? "overflow";
    this.store.updateRangeStyle((s) => {
      const updated = { ...(s ?? {}), overflow: next };
      delete updated.wrap;
      return updated;
    });
    this.grid.focus();
  }

  private syncState(): void {
    const active = this.store.getActiveCell();
    const cell = this.store.getCellData(active.row, active.col);
    const s = cell?.s;

    this.undoBtn.setAttribute("aria-disabled", String(!this.store.canUndo()));
    this.redoBtn.setAttribute("aria-disabled", String(!this.store.canRedo()));

    this.boldBtn.setAttribute("aria-pressed", String(Boolean(s?.bold)));
    this.italicBtn.setAttribute("aria-pressed", String(Boolean(s?.italic)));
    this.strikeBtn.setAttribute("aria-pressed", String(Boolean(s?.strike)));
    const sel = this.store.getSelection();
    const isMulti = sel.start.row !== sel.end.row || sel.start.col !== sel.end.col;
    const hasMerge = this.store.hasMergeInRange();
    this.mergeBtn.setAttribute("aria-pressed", String(hasMerge));
    this.mergeBtn.setAttribute("aria-disabled", String(!isMulti && !hasMerge));
    this.mergeBtn.setAttribute("aria-label", hasMerge ? t("tb.unmerge") : t("tb.merge"));

    for (const [align, btn] of this.alignBtns) {
      btn.setAttribute("aria-pressed", String(s?.align === align));
    }

    const activeVAlign: CellVAlign = s?.vAlign ?? "middle";
    renderVAlignIcon(this.vAlignIconEl, activeVAlign);
    this.vAlignBtn.toggleClass("is-active", s?.vAlign !== undefined);

    /* Font family label sync (deferred)
    const fontLabel =
      s?.fontFamily === "sans"
        ? "Sans"
        : s?.fontFamily === "serif"
          ? t("font.serif")
          : s?.fontFamily === "mono"
            ? "Mono"
            : s?.fontFamily ?? t("tb.fontShort");
    this.fontLabelEl.setText(fontLabel);
    this.fontBtn.toggleClass("is-active", s?.fontFamily !== undefined);
    */

    this.fontSizeLabelEl.setText(s?.fontSize ? String(s.fontSize) : t("tb.sizeShort"));

    // Reflect active cell colors on toolbar indicator bars
    const fgCss = colorValueToCssVar(s?.fg) || "var(--text-normal)";
    this.fgBarEl.setCssProps({ "--os-bar-color": fgCss });

    const bgCss = colorValueToCssVar(s?.bg) || "var(--background-modifier-border-hover)";
    this.bgBarEl.setCssProps({ "--os-bar-color": bgCss });

    // Reflect 3-state text overflow mode
    const mode: TextOverflowMode = s?.overflow ?? (s?.wrap ? "wrap" : "overflow");
    const meta = OVERFLOW_META[mode];
    this.overflowIconEl.empty();
    setIcon(this.overflowIconEl, meta.icon);
    this.overflowBtn.setAttribute("aria-label", t(meta.labelKey));
    this.overflowBtn.toggleClass("is-active", mode !== "overflow");

    const effectiveFmt = resolveEffectiveFormat(
      s,
      getColumnMeta(this.store.getActiveSheet(), active.col),
    );
    const fmtType = effectiveFmt?.type ?? "auto";
    const fmtIcon = FORMAT_ICONS[fmtType] ?? "sparkles";
    if (fmtIcon !== this.lastFormatIcon) {
      this.formatIconEl.empty();
      setIcon(this.formatIconEl, fmtIcon);
      this.lastFormatIcon = fmtIcon;
    }
    const labels: Record<string, string> = {
      auto: t("tb.auto"),
      number: "123",
      currency: effectiveFmt?.currency ?? this.callbacks.getDefaultCurrency(),
      percent: "%",
      date: t("fmt.dateShort"),
      text: t("fmt.textShort"),
    };
    this.formatLabelEl.setText(labels[fmtType] ?? t("tb.auto"));
    this.formatBtn.toggleClass("is-active", fmtType !== "auto");
  }

  private installRovingTabindexFallback(): void {
    if ("focusGroup" in HTMLElement.prototype) return;
    const getButtons = (): HTMLButtonElement[] =>
      Array.from(this.barEl.querySelectorAll<HTMLButtonElement>("button"));

    const items = getButtons();
    items.forEach((b, i) => {
      b.tabIndex = i === 0 ? 0 : -1;
    });

    this.registerDomEvent(this.barEl, "focusin", (evt) => {
      const target = evt.targetNode;
      if (!target || target.nodeType !== Node.ELEMENT_NODE) return;
      const list = getButtons();
      if (!list.includes(target as HTMLButtonElement)) return;
      for (const b of list) {
        b.tabIndex = b === target ? 0 : -1;
      }
    });

    this.registerDomEvent(this.barEl, "keydown", (evt) => {
      const list = getButtons().filter((b) => b.offsetParent !== null);
      if (list.length === 0) return;
      const idx = list.findIndex((b) => b === this.barEl.doc.activeElement);
      if (idx === -1) return;

      const rtl = this.barEl.win.getComputedStyle(this.barEl).direction === "rtl";
      let nextIdx = -1;
      if (evt.key === "ArrowRight") nextIdx = (idx + (rtl ? -1 : 1) + list.length) % list.length;
      else if (evt.key === "ArrowLeft") nextIdx = (idx + (rtl ? 1 : -1) + list.length) % list.length;
      else if (evt.key === "Home") nextIdx = 0;
      else if (evt.key === "End") nextIdx = list.length - 1;

      if (nextIdx >= 0) {
        evt.preventDefault();
        list[nextIdx]?.focus();
      }
    });
  }
}
