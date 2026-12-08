import { Component, Menu, setIcon } from "obsidian";
import type { CellAlign } from "../model/types";
import type { WorkbookStore } from "../state/store";
import {
  insertAutoSum,
  openColorMenu,
  openFormatMenu,
} from "./menus";
import type { VirtualGrid } from "./VirtualGrid";

export interface ToolbarCallbacks {
  getDefaultCurrency: () => string;
  getDefaultDecimals: () => number;
  onToggleFind: () => void;
  onCopyMarkdown: () => void;
  onExportMarkdown: () => void;
  onExportCsv: () => void;
  onImportCsv: () => void;
}

export class SheetToolbar extends Component {
  private barEl: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private boldBtn!: HTMLButtonElement;
  private italicBtn!: HTMLButtonElement;
  private strikeBtn!: HTMLButtonElement;
  private alignBtns = new Map<CellAlign, HTMLButtonElement>();
  private formatBtn!: HTMLButtonElement;
  private formatLabelEl!: HTMLElement;
  private wrapBtn!: HTMLButtonElement;

  constructor(
    containerEl: HTMLElement,
    private readonly store: WorkbookStore,
    private readonly grid: VirtualGrid,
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
      attr: { role: "toolbar", "aria-labelledby": labelId },
    });
  }

  override onload(): void {
    this.buildControls();
    this.syncState();

    const unsub = this.store.subscribe(() => {
      this.syncState();
    });
    this.register(unsub);
  }

  private buildControls(): void {
    this.undoBtn = this.makeIconBtn("undo-2", "Undo", () => {
      this.store.undo();
      this.grid.focus();
    });
    this.redoBtn = this.makeIconBtn("redo-2", "Redo", () => {
      this.store.redo();
      this.grid.focus();
    });

    this.addDivider();

    this.boldBtn = this.makeIconBtn("bold", "Bold", () => {
      this.toggleFlag("bold");
    });
    this.italicBtn = this.makeIconBtn("italic", "Italic", () => {
      this.toggleFlag("italic");
    });
    this.strikeBtn = this.makeIconBtn(
      "strikethrough",
      "Strikethrough",
      () => {
        this.toggleFlag("strike");
      },
      "os-tb-secondary",
    );

    this.addDivider("os-tb-secondary");

    this.alignBtns.set(
      "left",
      this.makeIconBtn(
        "align-left",
        "Align left",
        () => this.setAlign("left"),
        "os-tb-secondary",
      ),
    );
    this.alignBtns.set(
      "center",
      this.makeIconBtn(
        "align-center",
        "Align center",
        () => this.setAlign("center"),
        "os-tb-secondary",
      ),
    );
    this.alignBtns.set(
      "right",
      this.makeIconBtn(
        "align-right",
        "Align right",
        () => this.setAlign("right"),
        "os-tb-secondary",
      ),
    );

    this.addDivider();

    // Format dropdown button
    this.formatBtn = this.barEl.createEl("button", {
      cls: "clickable-icon os-tb-btn os-tb-format-btn",
      attr: {
        type: "button",
        "aria-label": "Number format",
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
    this.registerDomEvent(this.formatBtn, "click", (evt) => {
      openFormatMenu(
        evt,
        this.store,
        this.callbacks.getDefaultCurrency(),
        this.callbacks.getDefaultDecimals(),
      );
    });

    this.makeIconBtn("palette", "Cell background color", (evt) => {
      openColorMenu(evt, this.store);
    });

    this.wrapBtn = this.makeIconBtn(
      "wrap-text",
      "Wrap text",
      () => this.toggleFlag("wrap"),
      "os-tb-secondary",
    );

    this.addDivider();

    this.makeIconBtn("sigma", "Insert SUM formula", () => {
      insertAutoSum(this.store, this.grid);
    });

    this.barEl.createDiv({ cls: "os-tb-spacer" });

    this.makeIconBtn("search", "Find in sheet", () => {
      this.callbacks.onToggleFind();
    });

    this.makeIconBtn("ellipsis", "More options", (evt) => {
      this.openOverflowMenu(evt);
    });
  }

  private makeIconBtn(
    icon: string,
    label: string,
    onClick: (evt: MouseEvent) => void,
    extraCls?: string,
  ): HTMLButtonElement {
    const btn = this.barEl.createEl("button", {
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

  private addDivider(extraCls?: string): void {
    this.barEl.createDiv({
      cls: extraCls ? `os-tb-divider ${extraCls}` : "os-tb-divider",
      attr: { "aria-hidden": "true" },
    });
  }

  private toggleFlag(flag: "bold" | "italic" | "strike" | "wrap"): void {
    const active = this.store.getActiveCell();
    const cur = this.store.getCellData(active.row, active.col)?.s?.[flag] ?? false;
    this.store.updateRangeStyle((s) => ({ ...(s ?? {}), [flag]: !cur }));
    this.grid.focus();
  }

  private setAlign(align: CellAlign): void {
    this.store.updateRangeStyle((s) => ({ ...(s ?? {}), align }));
    this.grid.focus();
  }

  private syncState(): void {
    const active = this.store.getActiveCell();
    const cell = this.store.getCellData(active.row, active.col);
    const s = cell?.s;

    this.undoBtn.disabled = !this.store.canUndo();
    this.redoBtn.disabled = !this.store.canRedo();

    this.boldBtn.toggleClass("is-active", Boolean(s?.bold));
    this.italicBtn.toggleClass("is-active", Boolean(s?.italic));
    this.strikeBtn.toggleClass("is-active", Boolean(s?.strike));
    this.wrapBtn.toggleClass("is-active", Boolean(s?.wrap));

    for (const [align, btn] of this.alignBtns) {
      btn.toggleClass("is-active", s?.align === align);
    }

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
        .setTitle("Align left")
        .setIcon("align-left")
        .onClick(() => this.setAlign("left")),
    );
    menu.addItem((item) =>
      item
        .setTitle("Align center")
        .setIcon("align-center")
        .onClick(() => this.setAlign("center")),
    );
    menu.addItem((item) =>
      item
        .setTitle("Align right")
        .setIcon("align-right")
        .onClick(() => this.setAlign("right")),
    );
    menu.addItem((item) =>
      item
        .setTitle("Toggle text wrap")
        .setIcon("wrap-text")
        .onClick(() => this.toggleFlag("wrap")),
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
