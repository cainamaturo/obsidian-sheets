import { Component, setIcon } from "obsidian";
import { FUNCTION_CATALOG, type FunctionDoc } from "../formula/functions";
import { formatRangeAddress } from "../model/address";
import type { WorkbookStore } from "../state/store";
import type { VirtualGrid } from "./VirtualGrid";

export class FormulaBar extends Component {
  private barEl: HTMLElement;
  private addrEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private hintEl: HTMLElement;
  private syncingFromGrid = false;

  constructor(
    containerEl: HTMLElement,
    private readonly store: WorkbookStore,
    private readonly grid: VirtualGrid,
  ) {
    super();
    this.barEl = containerEl.createDiv({ cls: "os-formula-bar" });
    this.addrEl = this.barEl.createDiv({
      cls: "os-addr-badge",
      text: "A1",
      attr: { "aria-label": "Selected cell address" },
    });
    const fxEl = this.barEl.createSpan({
      cls: "os-fx-badge",
      attr: { "aria-hidden": "true" },
    });
    setIcon(fxEl, "function-square");
    this.inputEl = this.barEl.createEl("input", {
      type: "text",
      cls: "os-formula-input",
      attr: {
        placeholder: "Enter value or formula",
        "aria-label": "Formula bar",
        autocomplete: "off",
        spellcheck: "false",
      },
    });
    this.hintEl = containerEl.createDiv({ cls: "os-fn-hint os-hidden" });
  }

  override onload(): void {
    this.syncFromSelection();

    const unsub = this.store.subscribe((evt) => {
      if (evt.type === "selection" || evt.type === "cells" || evt.type === "sheet" || evt.type === "reset") {
        if (!this.grid.isCurrentlyEditing()) {
          this.syncFromSelection();
        }
      }
    });
    this.register(unsub);

    this.registerDomEvent(this.inputEl, "focus", () => {
      if (!this.grid.isCurrentlyEditing()) {
        this.updateFunctionHint(this.inputEl.value);
      }
    });

    this.registerDomEvent(this.inputEl, "input", () => {
      if (this.syncingFromGrid) return;
      this.grid.setEditingValueFromExternal(this.inputEl.value);
      this.updateFunctionHint(this.inputEl.value);
    });

    this.registerDomEvent(this.inputEl, "keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        if (this.grid.isCurrentlyEditing()) {
          this.grid.commitEdit("down");
        } else {
          const active = this.store.getActiveCell();
          this.store.setCellRaw(active.row, active.col, this.inputEl.value);
          this.grid.focus();
        }
        this.hideHint();
      } else if (evt.key === "Escape") {
        evt.preventDefault();
        this.grid.cancelEdit();
        this.syncFromSelection();
        this.hideHint();
        this.grid.focus();
      }
    });

    this.registerDomEvent(this.inputEl, "blur", (evt) => {
      const related = evt.relatedTarget;
      if (
        related &&
        typeof related === "object" &&
        "nodeType" in related &&
        (related as Node).nodeType === Node.ELEMENT_NODE &&
        (related as Element).closest(".os-fn-hint")
      ) {
        return;
      }
      this.hideHint();
    });
  }

  onGridEditStateChange(editing: { active: boolean; value: string }): void {
    this.syncingFromGrid = true;
    if (editing.active) {
      if (this.barEl.doc.activeElement !== this.inputEl) {
        this.inputEl.value = editing.value;
      }
      this.updateFunctionHint(editing.value);
    } else {
      this.syncFromSelection();
      this.hideHint();
    }
    this.syncingFromGrid = false;
  }

  focusInput(): void {
    this.inputEl.focus();
    const len = this.inputEl.value.length;
    this.inputEl.setSelectionRange(len, len);
  }

  private syncFromSelection(): void {
    const sel = this.store.getSelection();
    const active = this.store.getActiveCell();
    this.addrEl.setText(formatRangeAddress(sel));
    this.inputEl.value = this.store.getRawInputText(active.row, active.col);
  }

  private updateFunctionHint(value: string): void {
    const trimmed = value.trim();
    if (!trimmed.startsWith("=")) {
      this.hideHint();
      return;
    }

    // Match the last function token being typed, e.g. "=SUM(" or "=AV"
    const match = /([A-Za-z]+)\(?[^()]*$/.exec(trimmed);
    if (!match || !match[1]) {
      this.hideHint();
      return;
    }

    const prefix = match[1].toUpperCase();
    const matches = FUNCTION_CATALOG.filter((fn) =>
      fn.name.startsWith(prefix),
    ).slice(0, 4);

    if (matches.length === 0) {
      this.hideHint();
      return;
    }

    this.renderHints(matches, prefix);
  }

  private renderHints(docs: FunctionDoc[], prefix: string): void {
    this.hintEl.empty();
    this.hintEl.removeClass("os-hidden");

    for (const doc of docs) {
      const chip = this.hintEl.createEl("button", {
        cls: "os-fn-chip",
        attr: { type: "button" },
      });
      chip.createSpan({ cls: "os-fn-sig", text: doc.signature });
      chip.createSpan({ cls: "os-fn-summary", text: doc.summary });
      chip.addEventListener("mousedown", (evt) => {
        evt.preventDefault();
        const cur = this.inputEl.value;
        const replaced = cur.replace(
          new RegExp(`${prefix}$`, "i"),
          `${doc.name}(`,
        );
        this.inputEl.value = replaced;
        this.grid.setEditingValueFromExternal(replaced);
        this.inputEl.focus();
      });
    }
  }

  private hideHint(): void {
    this.hintEl.addClass("os-hidden");
    this.hintEl.empty();
  }
}
