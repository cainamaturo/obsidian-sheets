import { Component } from "obsidian";

export interface PopoverOptions {
  /** Use "menu" only for keyboard-navigable vertical option lists; "group" for visual swatch/border grids. */
  role?: "menu" | "group";
  alignEnd?: boolean;
  label?: string;
}

/**
 * Shared click-to-toggle popover manager for toolbar & view-header dropdowns.
 * Prevents the classic re-open bug where outside-dismiss fires before the trigger's click.
 */
export class PopoverManager extends Component {
  private activeKey: string | null = null;
  private activeAnchor: HTMLElement | null = null;
  private panelEl: HTMLElement | null = null;
  private suppressedKey: string | null = null;
  private docListenersBound = false;

  constructor(private readonly rootEl: HTMLElement) {
    super();
  }

  override onload(): void {
    this.bindGlobalDismiss();
  }

  override onunload(): void {
    this.close();
  }

  isOpen(key: string): boolean {
    return this.activeKey === key;
  }

  close(restoreFocus = false): void {
    const anchor = this.activeAnchor;
    if (this.panelEl) {
      this.panelEl.remove();
      this.panelEl = null;
    }
    if (anchor) {
      anchor.setAttribute("aria-expanded", "false");
    }
    this.activeKey = null;
    this.activeAnchor = null;
    if (restoreFocus && anchor) {
      anchor.focus({ preventScroll: true });
    }
  }

  toggle(
    key: string,
    anchorEl: HTMLElement,
    buildContent: (panelEl: HTMLElement, close: () => void) => void,
    opts?: PopoverOptions,
  ): void {
    // If pointerdown on this same anchor just closed it, consume this click cleanly.
    if (this.suppressedKey === key) {
      this.suppressedKey = null;
      return;
    }

    if (this.activeKey === key) {
      this.close();
      return;
    }

    this.close();

    const doc = anchorEl.doc;
    const panel = doc.body.createDiv({
      cls: opts?.role === "menu" ? "os-popover os-popover-menu" : "os-popover",
      attr: {
        role: opts?.role === "menu" ? "menu" : "group",
      },
    });
    if (opts?.label) {
      const id = `os-pop-lbl-${Math.random().toString(36).slice(2, 8)}`;
      panel.createSpan({ cls: "os-sr-only", text: opts.label, attr: { id } });
      panel.setAttribute("aria-labelledby", id);
    }

    this.activeKey = key;
    this.activeAnchor = anchorEl;
    this.panelEl = panel;
    anchorEl.setAttribute("aria-expanded", "true");

    buildContent(panel, () => this.close(true));
    this.positionPanel(panel, anchorEl, Boolean(opts?.alignEnd));

    if (opts?.role === "menu") {
      this.wireMenuKeyboard(panel);
    }
  }

  private bindGlobalDismiss(): void {
    if (this.docListenersBound) return;
    this.docListenersBound = true;
    const doc = this.rootEl.doc;

    this.registerDomEvent(
      doc,
      "pointerdown",
      (evt) => {
        if (!this.panelEl || !this.activeKey) return;
        const target = evt.targetNode;
        const targetEl =
          target && target.nodeType === Node.ELEMENT_NODE
            ? (target as Element)
            : target?.parentElement ?? null;

        if (targetEl && this.panelEl.contains(targetEl)) {
          return;
        }
        if (
          targetEl &&
          this.activeAnchor &&
          this.activeAnchor.contains(targetEl)
        ) {
          this.suppressedKey = this.activeKey;
          this.close();
          window.setTimeout(() => {
            this.suppressedKey = null;
          }, 250);
          return;
        }
        this.close();
      },
      true,
    );

    this.registerDomEvent(doc, "keydown", (evt) => {
      if (evt.key === "Escape" && this.panelEl) {
        evt.preventDefault();
        evt.stopPropagation();
        this.close(true);
      }
    });

    this.registerDomEvent(this.rootEl.win, "resize", () => {
      if (this.panelEl && this.activeAnchor) {
        this.positionPanel(this.panelEl, this.activeAnchor, false);
      }
    });
  }

  private positionPanel(
    panel: HTMLElement,
    anchor: HTMLElement,
    alignEnd: boolean,
  ): void {
    const win = anchor.win;
    const rect = anchor.getBoundingClientRect();
    const pRect = panel.getBoundingClientRect();
    const margin = 8;

    const fitsBelow = rect.bottom + 4 + pRect.height <= win.innerHeight - margin;
    const top = fitsBelow
      ? rect.bottom + 4
      : Math.max(margin, rect.top - pRect.height - 4);

    let left = alignEnd ? rect.right - pRect.width : rect.left;
    left = Math.max(margin, Math.min(left, win.innerWidth - pRect.width - margin));

    panel.setCssProps({
      "--os-pop-x": `${Math.round(left)}px`,
      "--os-pop-y": `${Math.round(top)}px`,
    });
  }

  private wireMenuKeyboard(panel: HTMLElement): void {
    const getItems = (): HTMLElement[] =>
      Array.from(panel.querySelectorAll<HTMLElement>('[role="menuitem"]'));

    const items = getItems();
    if (items[0]) {
      items[0].focus({ preventScroll: true });
    }

    panel.addEventListener("keydown", (evt) => {
      const list = getItems();
      if (list.length === 0) return;
      const curIdx = list.findIndex((el) => el === panel.doc.activeElement);

      if (evt.key === "ArrowDown") {
        evt.preventDefault();
        const next = list[(curIdx + 1) % list.length];
        next?.focus();
      } else if (evt.key === "ArrowUp") {
        evt.preventDefault();
        const prev = list[(curIdx - 1 + list.length) % list.length];
        prev?.focus();
      } else if (evt.key === "Home") {
        evt.preventDefault();
        list[0]?.focus();
      } else if (evt.key === "End") {
        evt.preventDefault();
        list[list.length - 1]?.focus();
      } else if (evt.key === "Tab") {
        this.close();
      }
    });
  }
}
