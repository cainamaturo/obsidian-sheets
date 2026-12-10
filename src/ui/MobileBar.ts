import { Component, Menu, Notice, setIcon } from "obsidian";
import { getLocalizedFunctionName } from "../i18n/formulaAliases";
import { getActiveLocale, t } from "../i18n/index";
import { getLocaleMeta } from "../i18n/localeMeta";
import type { WorkbookStore } from "../state/store";
import {
  insertAutoSum,
  openCellContextMenu,
  openColorMenu,
  openFormatMenu,
} from "./menus";
import type { VirtualGrid } from "./VirtualGrid";

export interface MobileBarCallbacks {
  getDefaultCurrency: () => string;
  getDefaultDecimals: () => number;
  onCopyMarkdown: () => void;
  isLocalizedFormulas?: () => boolean;
}

/**
 * Touch-first bottom action bar shown on Obsidian Mobile and coarse-pointer devices.
 * Browse mode prevents accidental keyboard popups while scrolling;
 * Edit mode reveals formula quick-keys and thumb-friendly Cancel / Done controls.
 */
export class MobileBar extends Component {
  private barEl: HTMLElement;
  private browseRowEl: HTMLElement;
  private editRowEl: HTMLElement;

  constructor(
    containerEl: HTMLElement,
    private readonly store: WorkbookStore,
    private readonly grid: VirtualGrid,
    private readonly callbacks: MobileBarCallbacks,
  ) {
    super();
    const labelId = `os-mobile-label-${Math.random().toString(36).slice(2, 8)}`;
    containerEl.createSpan({
      cls: "os-sr-only",
      text: t("bar.mobAria"),
      attr: { id: labelId },
    });
    this.barEl = containerEl.createDiv({
      cls: "os-mobile-bar",
      attr: { role: "toolbar", "aria-labelledby": labelId },
    });
    this.browseRowEl = this.barEl.createDiv({ cls: "os-mobile-row" });
    this.editRowEl = this.barEl.createDiv({ cls: "os-mobile-edit-row os-hidden" });
  }

  override onload(): void {
    this.buildBrowseRow();
    this.buildEditRow();
  }

  onEditStateChange(active: boolean): void {
    this.browseRowEl.toggleClass("os-hidden", active);
    this.editRowEl.toggleClass("os-hidden", !active);
  }

  private buildBrowseRow(): void {
    const loc = getActiveLocale();
    const localized = this.callbacks.isLocalizedFormulas?.() ?? false;
    const sumLabel = getLocalizedFunctionName("SUM", loc, localized);

    this.makeBtn(this.browseRowEl, "pencil", t("bar.mobEdit"), () => {
      this.grid.startEdit();
    });
    this.makeBtn(this.browseRowEl, "sigma", sumLabel, () => {
      insertAutoSum(this.store, this.grid, localized);
    });
    this.makeBtn(this.browseRowEl, "list-plus", t("bar.mobRow"), () => {
      const active = this.store.getActiveCell();
      this.store.insertRows(active.row + 1, 1);
      this.store.setSelection({ row: active.row + 1, col: active.col });
    });
    this.makeBtn(this.browseRowEl, "palette", t("bar.mobStyle"), (evt) => {
      this.openMobileStyleMenu(evt);
    });
    this.makeBtn(this.browseRowEl, "ellipsis", t("bar.mobMore"), (evt) => {
      openCellContextMenu(
        evt,
        this.store,
        this.grid,
        this.store.getActiveCell(),
        this.callbacks.onCopyMarkdown,
      );
    });
  }

  private buildEditRow(): void {
    const loc = getActiveLocale();
    const localized = this.callbacks.isLocalizedFormulas?.() ?? false;
    const sumFn = getLocalizedFunctionName("SUM", loc, localized);
    const avgFn = getLocalizedFunctionName("AVERAGE", loc, localized);
    const argSep = localized ? getLocaleMeta(loc).argSep : ",";

    const formulaKeys = [
      "=",
      `${sumFn}(`,
      `${avgFn}(`,
      "(",
      ")",
      ":",
      argSep,
      "+",
      "-",
      "*",
      "/",
      "$",
    ];

    const keysEl = this.editRowEl.createDiv({ cls: "os-mobile-keys" });
    for (const token of formulaKeys) {
      const chip = keysEl.createEl("button", {
        cls: "os-mobile-key",
        text: token,
        attr: {
          type: "button",
          "aria-label": t("bar.mobIns", { token }),
        },
      });
      this.registerDomEvent(chip, "pointerdown", (evt) => {
        evt.preventDefault();
      });
      this.registerDomEvent(chip, "click", () => {
        this.grid.insertTextIntoEditor(token);
      });
    }

    const actionsEl = this.editRowEl.createDiv({ cls: "os-mobile-edit-actions" });

    const cancelBtn = actionsEl.createEl("button", {
      cls: "clickable-icon os-mobile-btn",
      attr: { type: "button", "aria-label": t("bar.mobCancel") },
    });
    const cancelIcon = cancelBtn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(cancelIcon, "x");
    this.registerDomEvent(cancelBtn, "pointerdown", (evt) => evt.preventDefault());
    this.registerDomEvent(cancelBtn, "click", () => this.grid.cancelEdit());

    const doneBtn = actionsEl.createEl("button", {
      cls: "os-mobile-btn mod-cta",
      attr: { type: "button", "aria-label": t("bar.mobApply") },
    });
    const doneIcon = doneBtn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(doneIcon, "check");
    this.registerDomEvent(doneBtn, "pointerdown", (evt) => evt.preventDefault());
    this.registerDomEvent(doneBtn, "click", () => this.grid.commitEdit("down"));
  }

  private makeBtn(
    parent: HTMLElement,
    icon: string,
    label: string,
    onClick: (evt: MouseEvent) => void,
  ): void {
    const btn = parent.createEl("button", {
      cls: "clickable-icon os-mobile-btn",
      attr: { type: "button", "aria-label": label },
    });
    const iconEl = btn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(iconEl, icon);
    btn.createSpan({ cls: "os-mobile-label", text: label });
    this.registerDomEvent(btn, "click", onClick);
  }

  private openMobileStyleMenu(evt: MouseEvent): void {
    const active = this.store.getActiveCell();
    const s = this.store.getCellData(active.row, active.col)?.s;
    const menu = new Menu();

    menu.addItem((item) =>
      item
        .setTitle(t("tb.bold"))
        .setIcon("bold")
        .setChecked(Boolean(s?.bold))
        .onClick(() =>
          this.store.updateRangeStyle((cur) => ({
            ...(cur ?? {}),
            bold: !cur?.bold,
          })),
        ),
    );
    menu.addItem((item) =>
      item
        .setTitle(t("tb.italic"))
        .setIcon("italic")
        .setChecked(Boolean(s?.italic))
        .onClick(() =>
          this.store.updateRangeStyle((cur) => ({
            ...(cur ?? {}),
            italic: !cur?.italic,
          })),
        ),
    );
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(t("tb.numFmt"))
        .setIcon("hash")
        .onClick(() =>
          openFormatMenu(
            evt,
            this.store,
            this.callbacks.getDefaultCurrency(),
            this.callbacks.getDefaultDecimals(),
          ),
        ),
    );
    menu.addItem((item) =>
      item
        .setTitle(t("tb.bg"))
        .setIcon("palette")
        .onClick(() => openColorMenu(evt, this.store)),
    );
    menu.addSeparator();
    const vAligns: Array<{ val: "top" | "middle" | "bottom"; key: "tb.vAlignT" | "tb.vAlignM" | "tb.vAlignB" }> = [
      { val: "top", key: "tb.vAlignT" },
      { val: "middle", key: "tb.vAlignM" },
      { val: "bottom", key: "tb.vAlignB" },
    ];
    for (const va of vAligns) {
      menu.addItem((item) =>
        item
          .setTitle(t(va.key))
          .setChecked((s?.vAlign ?? "middle") === va.val)
          .onClick(() =>
            this.store.updateRangeStyle((cur) => ({ ...(cur ?? {}), vAlign: va.val })),
          ),
      );
    }
    const sel = this.store.getSelection();
    const isMulti = sel.start.row !== sel.end.row || sel.start.col !== sel.end.col;
    const hasMerge = this.store.hasMergeInRange();
    if (isMulti || hasMerge) {
      menu.addSeparator();
      if (isMulti) {
        menu.addItem((item) =>
          item
            .setTitle(t("tb.mergeAll"))
            .onClick(() => {
              if (this.store.mergeRange("all") === "frozen-seam") {
                new Notice(t("ntc.mergeFrozen"));
              }
            }),
        );
      }
      if (hasMerge) {
        menu.addItem((item) =>
          item
            .setTitle(t("tb.unmerge"))
            .onClick(() => this.store.unmergeRange()),
        );
      }
    }
    /* Font family selection (deferred — uncomment to re-enable on mobile)
    menu.addSeparator();
    const fonts: Array<{ val: string | undefined; label: string }> = [
      { val: undefined, label: `${t("tb.font")}: ${t("fmt.default")}` },
      { val: "sans", label: `${t("tb.font")}: ${t("font.sans")}` },
      { val: "serif", label: `${t("tb.font")}: ${t("font.serif")}` },
      { val: "mono", label: `${t("tb.font")}: ${t("font.mono")}` },
    ];
    for (const f of fonts) {
      menu.addItem((item) =>
        item
          .setTitle(f.label)
          .setChecked(s?.fontFamily === f.val)
          .onClick(() =>
            this.store.updateRangeStyle((cur) => {
              const next = { ...(cur ?? {}) };
              if (f.val) next.fontFamily = f.val;
              else delete next.fontFamily;
              return next;
            }),
          ),
      );
    }
    */
    menu.showAtMouseEvent(evt);
  }
}
