import { Component, Menu, setIcon } from "obsidian";
import type { CustomCurrencyDef } from "../format/formatter";
import type {
  BorderStyleKind,
  CellAlign,
  ColorValue,
  TextOverflowMode,
} from "../model/types";
import type { WorkbookStore } from "../state/store";
import { insertAutoSum } from "./menus";
import {
  buildBorderPickerContent,
  buildColorPickerContent,
  buildFontSizeMenuContent,
  buildFormatMenuContent,
  colorValueToCssVar,
} from "./pickers";
import type { PopoverManager } from "./Popover";
import type { VirtualGrid } from "./VirtualGrid";

export interface ToolbarCallbacks {
  getDefaultCurrency: () => string;
  getDefaultDecimals: () => number;
  getCustomCurrencies: () => CustomCurrencyDef[];
  getRecentColors: () => string[];
  onSaveRecentColor: (hex: string) => void;
  onToggleFind: () => void;
  onCopyMarkdown: () => void;
  onExportMarkdown: () => void;
  onExportCsv: () => void;
  onImportCsv: () => void;
}

const OVERFLOW_CYCLE: TextOverflowMode[] = ["overflow", "wrap", "clip"];

const OVERFLOW_META: Record<
  TextOverflowMode,
  { icon: string; label: string }
> = {
  overflow: { icon: "arrow-right-from-line", label: "Text wrapping: overflow" },
  wrap: { icon: "wrap-text", label: "Text wrapping: wrap" },
  clip: { icon: "scissors", label: "Text wrapping: clip" },
};

export class SheetToolbar extends Component {
  private barEl: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private boldBtn!: HTMLButtonElement;
  private italicBtn!: HTMLButtonElement;
  private strikeBtn!: HTMLButtonElement;
  private fontSizeBtn!: HTMLButtonElement;
  private fontSizeLabelEl!: HTMLElement;
  private fgBtn!: HTMLButtonElement;
  private fgBarEl!: HTMLElement;
  private bgBtn!: HTMLButtonElement;
  private bgBarEl!: HTMLElement;
  private borderBtn!: HTMLButtonElement;
  private alignBtns = new Map<CellAlign, HTMLButtonElement>();
  private formatBtn!: HTMLButtonElement;
  private formatLabelEl!: HTMLElement;
  private overflowBtn!: HTMLButtonElement;
  private overflowIconEl!: HTMLElement;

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
      text: "Spreadsheet formatting",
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
    const historyGroup = this.makeGroup("History");
    this.undoBtn = this.makeIconBtn(historyGroup, "undo-2", "Undo", () => {
      if (this.undoBtn.getAttribute("aria-disabled") === "true") return;
      this.store.undo();
      this.grid.focus();
    });
    this.redoBtn = this.makeIconBtn(historyGroup, "redo-2", "Redo", () => {
      if (this.redoBtn.getAttribute("aria-disabled") === "true") return;
      this.store.redo();
      this.grid.focus();
    });

    this.addDivider();

    const textGroup = this.makeGroup("Text style");
    this.boldBtn = this.makeToggleBtn(textGroup, "bold", "Bold", () => {
      this.toggleFlag("bold");
    });
    this.italicBtn = this.makeToggleBtn(textGroup, "italic", "Italic", () => {
      this.toggleFlag("italic");
    });
    this.strikeBtn = this.makeToggleBtn(
      textGroup,
      "strikethrough",
      "Strikethrough",
      () => this.toggleFlag("strike"),
      "os-tb-secondary",
    );

    // Font size toggle dropdown
    this.fontSizeBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-format-btn os-tb-secondary",
      attr: {
        type: "button",
        "aria-label": "Font size",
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
        { role: "menu", label: "Font size" },
      );
    });

    // Text color button with active color bar
    this.fgBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-color-btn",
      attr: {
        type: "button",
        "aria-label": "Text color",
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
        { role: "group", label: "Text color" },
      );
    });

    // Background fill color button with active color bar
    this.bgBtn = textGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-color-btn",
      attr: {
        type: "button",
        "aria-label": "Background color",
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
        { role: "group", label: "Background color" },
      );
    });

    // Cell borders button
    this.borderBtn = this.makeIconBtn(textGroup, "grid-2x2", "Borders", () => {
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
        { role: "group", label: "Borders" },
      );
    });
    this.borderBtn.setAttribute("aria-expanded", "false");

    this.addDivider("os-tb-secondary");

    const alignGroup = this.makeGroup("Alignment", "os-tb-secondary");
    this.alignBtns.set(
      "left",
      this.makeToggleBtn(alignGroup, "align-left", "Align left", () =>
        this.setAlign("left"),
      ),
    );
    this.alignBtns.set(
      "center",
      this.makeToggleBtn(alignGroup, "align-center", "Align center", () =>
        this.setAlign("center"),
      ),
    );
    this.alignBtns.set(
      "right",
      this.makeToggleBtn(alignGroup, "align-right", "Align right", () =>
        this.setAlign("right"),
      ),
    );

    this.addDivider();

    const formatGroup = this.makeGroup("Cell format");
    this.formatBtn = formatGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-format-btn",
      attr: {
        type: "button",
        "aria-label": "Number format",
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "data-tooltip-position": "bottom",
      },
    });
    this.formatLabelEl = this.formatBtn.createSpan({
      cls: "os-tb-format-label",
      text: "Auto",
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
        { role: "menu", label: "Number format" },
      );
    });

    // 3-state wrap/overflow cycle button
    this.overflowBtn = formatGroup.createEl("button", {
      cls: "clickable-icon os-tb-btn",
      attr: {
        type: "button",
        "aria-label": OVERFLOW_META.overflow.label,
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

    this.makeIconBtn(formatGroup, "sigma", "Insert SUM formula", () => {
      insertAutoSum(this.store, this.grid);
    });

    this.barEl.createDiv({ cls: "os-tb-spacer" });

    this.makeIconBtn(this.barEl, "search", "Find in sheet", () => {
      this.callbacks.onToggleFind();
    });

    this.makeIconBtn(this.barEl, "ellipsis", "More options", (evt) => {
      this.openOverflowMenu(evt);
    });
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

    for (const [align, btn] of this.alignBtns) {
      btn.setAttribute("aria-pressed", String(s?.align === align));
    }

    this.fontSizeLabelEl.setText(s?.fontSize ? String(s.fontSize) : "Size");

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
    this.overflowBtn.setAttribute("aria-label", meta.label);
    this.overflowBtn.toggleClass("is-active", mode !== "overflow");

    const fmtType = s?.format?.type ?? "auto";
    const labels: Record<string, string> = {
      auto: "Auto",
      number: "123",
      currency: s?.format?.currency ?? this.callbacks.getDefaultCurrency(),
      percent: "%",
      date: "Date",
      text: "Text",
    };
    this.formatLabelEl.setText(labels[fmtType] ?? "Auto");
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

  private openOverflowMenu(evt: MouseEvent): void {
    const sheet = this.store.getActiveSheet();
    const menu = new Menu();

    menu.addItem((item) =>
      item
        .setTitle(sheet.frozenRows ? "Unfreeze header row" : "Freeze first row")
        .setIcon(sheet.frozenRows ? "pin-off" : "pin")
        .onClick(() => {
          this.store.setFrozen(sheet.frozenRows ? 0 : 1, undefined);
        }),
    );

    menu.addItem((item) =>
      item
        .setTitle("Add 25 rows at bottom")
        .setIcon("rows-3")
        .onClick(() => {
          this.store.insertRows(sheet.rowCount, 25);
        }),
    );

    menu.addItem((item) =>
      item
        .setTitle("Add column at right")
        .setIcon("columns-3")
        .onClick(() => {
          this.store.insertCols(sheet.colCount, 1);
        }),
    );

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("Copy selection as Markdown table")
        .setIcon("copy")
        .onClick(() => this.callbacks.onCopyMarkdown()),
    );
    menu.addItem((item) =>
      item
        .setTitle("Export sheet to Markdown")
        .setIcon("file-text")
        .onClick(() => this.callbacks.onExportMarkdown()),
    );
    menu.addItem((item) =>
      item
        .setTitle("Export sheet to CSV")
        .setIcon("download")
        .onClick(() => this.callbacks.onExportCsv()),
    );
    menu.addItem((item) =>
      item
        .setTitle("Import CSV into new tab")
        .setIcon("upload")
        .onClick(() => this.callbacks.onImportCsv()),
    );

    menu.showAtMouseEvent(evt);
  }
}
