import { App, Component, Notice, setIcon } from "obsidian";
import { formatCellValue, type FormatOptions } from "../format/formatter";
import { t } from "../i18n/index";
import type { WorkbookStore } from "../state/store";
import { openSheetTabMenu, SheetRenameModal } from "./menus";

export class SheetTabs extends Component {
  private barEl: HTMLElement;
  private tabsScrollEl: HTMLElement;
  private summaryBtn: HTMLButtonElement;
  private lastSumFormatted = "";

  constructor(
    containerEl: HTMLElement,
    private readonly app: App,
    private readonly store: WorkbookStore,
    private readonly getFormatOptions: () => FormatOptions,
    private readonly getStarterOpts: () => {
      rowCount: number;
      colCount: number;
      frozenRows: number;
    },
    private readonly isReadOnly?: () => boolean,
  ) {
    super();
    this.barEl = containerEl.createDiv({ cls: "os-bottom-bar" });
    const listLabelId = `os-tabs-label-${Math.random().toString(36).slice(2, 8)}`;
    this.barEl.createSpan({
      cls: "os-sr-only",
      text: t("bar.tabsAria"),
      attr: { id: listLabelId },
    });
    this.tabsScrollEl = this.barEl.createDiv({
      cls: "os-tabs-list",
      attr: { role: "tablist", "aria-labelledby": listLabelId },
    });

    const addBtn = this.barEl.createEl("button", {
      cls: "clickable-icon os-tab-add-btn",
      attr: {
        type: "button",
        "aria-label": t("bar.addSheet"),
        "data-tooltip-position": "top",
      },
    });
    const icon = addBtn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(icon, "plus");
    this.registerDomEvent(addBtn, "click", () => {
      this.store.addSheet(undefined, this.getStarterOpts());
    });

    this.summaryBtn = this.barEl.createEl("button", {
      cls: "clickable-icon os-status-summary os-hidden",
      attr: {
        type: "button",
        "aria-label": t("bar.sumAria"),
        "data-tooltip-position": "top",
      },
    });
    this.registerDomEvent(this.summaryBtn, "click", () => {
      if (!this.lastSumFormatted) return;
      void this.barEl.win.navigator.clipboard
        .writeText(this.lastSumFormatted)
        .then(() => {
          new Notice(t("ntc.copied", { val: this.lastSumFormatted }));
        })
        .catch(() => {
          // Ignore clipboard write failure
        });
    });
  }

  override onload(): void {
    this.renderTabs();
    this.renderSummary();

    const unsub = this.store.subscribe((evt) => {
      if (evt.type === "sheet" || evt.type === "structure" || evt.type === "reset") {
        this.renderTabs();
      }
      this.renderSummary();
    });
    this.register(unsub);
  }

  private renderTabs(): void {
    this.tabsScrollEl.empty();
    const wb = this.store.getWorkbook();
    const activeId = this.store.getActiveSheet().id;

    for (const sheet of wb.sheets) {
      const isActive = sheet.id === activeId;
      const tab = this.tabsScrollEl.createEl("button", {
        cls: isActive
          ? "clickable-icon os-sheet-tab is-active"
          : "clickable-icon os-sheet-tab",
        text: sheet.name,
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": String(isActive),
        },
      });
      tab.addEventListener("click", () => {
        this.store.setActiveSheet(sheet.id);
      });
      tab.addEventListener("dblclick", () => {
        if (this.isReadOnly?.()) return;
        new SheetRenameModal(this.app, sheet.name, (nextName) => {
          this.store.renameSheet(sheet.id, nextName);
        }).open();
      });
      tab.addEventListener("contextmenu", (evt) => {
        if (this.isReadOnly?.()) return;
        evt.preventDefault();
        openSheetTabMenu(evt, this.app, this.store, sheet.id);
      });
    }
  }

  private renderSummary(): void {
    const sel = this.store.getSelection();
    const isMulti =
      sel.start.row !== sel.end.row || sel.start.col !== sel.end.col;
    if (!isMulti) {
      this.summaryBtn.addClass("os-hidden");
      this.lastSumFormatted = "";
      return;
    }

    const stats = this.store.getSelectionSummary();
    if (stats.count === 0) {
      this.summaryBtn.addClass("os-hidden");
      this.lastSumFormatted = "";
      return;
    }

    const fmtOpts = this.getFormatOptions();
    const parts: string[] = [];

    if (stats.numericCount > 0) {
      const sumStr = formatCellValue(stats.sum, { type: "auto" }, fmtOpts);
      const avgStr = formatCellValue(stats.average, { type: "auto" }, fmtOpts);
      this.lastSumFormatted = sumStr;
      parts.push(t("bar.sum", { val: sumStr }));
      if (stats.numericCount > 1) {
        parts.push(t("bar.avg", { val: avgStr }));
      }
    } else {
      this.lastSumFormatted = String(stats.count);
    }
    parts.push(t("bar.count", { val: stats.count }));

    this.summaryBtn.setText(parts.join(" · "));
    this.summaryBtn.removeClass("os-hidden");
  }
}
