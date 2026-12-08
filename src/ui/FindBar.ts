import { Component, setIcon } from "obsidian";
import type { FormatOptions } from "../format/formatter";
import { t } from "../i18n/index";
import type { CellCoord } from "../model/types";
import type { WorkbookStore } from "../state/store";
import type { VirtualGrid } from "./VirtualGrid";

export class FindBar extends Component {
  private barEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private countEl: HTMLElement;
  private matches: CellCoord[] = [];
  private matchIdx = -1;

  constructor(
    containerEl: HTMLElement,
    private readonly store: WorkbookStore,
    private readonly grid: VirtualGrid,
    private readonly getFormatOptions: () => FormatOptions,
  ) {
    super();
    this.barEl = containerEl.createDiv({ cls: "os-find-bar os-hidden" });
    this.inputEl = this.barEl.createEl("input", {
      type: "search",
      cls: "os-find-input",
      attr: {
        placeholder: t("bar.findPh"),
        "aria-label": t("bar.findAria"),
      },
    });
    this.countEl = this.barEl.createSpan({ cls: "os-find-count", text: "" });

    const prevBtn = this.makeBtn("chevron-up", t("bar.findPrev"), () =>
      this.step(-1),
    );
    const nextBtn = this.makeBtn("chevron-down", t("bar.findNext"), () =>
      this.step(1),
    );
    const closeBtn = this.makeBtn("x", t("bar.findClose"), () => this.close());
    void prevBtn;
    void nextBtn;
    void closeBtn;
  }

  override onload(): void {
    this.registerDomEvent(this.inputEl, "input", () => {
      this.runSearch(true);
    });
    this.registerDomEvent(this.inputEl, "keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        this.step(evt.shiftKey ? -1 : 1);
      } else if (evt.key === "Escape") {
        evt.preventDefault();
        this.close();
      }
    });
  }

  open(): void {
    this.barEl.removeClass("os-hidden");
    this.inputEl.focus();
    this.inputEl.select();
    if (this.inputEl.value) {
      this.runSearch(false);
    }
  }

  toggle(): void {
    if (this.barEl.hasClass("os-hidden")) this.open();
    else this.close();
  }

  close(): void {
    this.barEl.addClass("os-hidden");
    this.matches = [];
    this.matchIdx = -1;
    this.countEl.setText("");
    this.grid.focus();
  }

  private runSearch(jump: boolean): void {
    const query = this.inputEl.value;
    if (!query.trim()) {
      this.matches = [];
      this.matchIdx = -1;
      this.countEl.setText("");
      return;
    }
    this.matches = this.store.findMatches(query, this.getFormatOptions());
    if (this.matches.length === 0) {
      this.matchIdx = -1;
      this.countEl.setText(t("bar.findZero"));
      return;
    }
    this.matchIdx = 0;
    this.updateCount();
    if (jump) this.jumpToCurrent();
  }

  private step(delta: number): void {
    if (this.matches.length === 0) {
      this.runSearch(true);
      return;
    }
    this.matchIdx =
      (this.matchIdx + delta + this.matches.length) % this.matches.length;
    this.updateCount();
    this.jumpToCurrent();
  }

  private jumpToCurrent(): void {
    const coord = this.matches[this.matchIdx];
    if (!coord) return;
    this.store.setSelection(coord);
    this.grid.scrollCellIntoView(coord);
  }

  private updateCount(): void {
    this.countEl.setText(`${this.matchIdx + 1} / ${this.matches.length}`);
  }

  private makeBtn(
    icon: string,
    label: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = this.barEl.createEl("button", {
      cls: "clickable-icon os-tb-btn",
      attr: { type: "button", "aria-label": label },
    });
    const span = btn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(span, icon);
    this.registerDomEvent(btn, "click", onClick);
    return btn;
  }
}
