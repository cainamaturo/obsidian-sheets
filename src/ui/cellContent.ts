import type { App } from "obsidian";

const LINK_TOKEN_RE =
  /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]+)/g;

/**
 * Safely renders plain cell text with clickable [[wikilinks]], [label](url),
 * and bare http(s) URLs using Obsidian DOM helpers (never innerHTML).
 */
export function renderCellDisplayContent(
  el: HTMLElement,
  text: string,
  app: App,
  sourcePath: string,
): void {
  el.empty();
  if (!text) return;

  // Fast path: most cells (especially numbers/currencies) contain no links
  if (!text.includes("[[") && !text.includes("http")) {
    el.setText(text);
    return;
  }

  LINK_TOKEN_RE.lastIndex = 0;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = LINK_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIdx) {
      el.appendText(text.slice(lastIdx, match.index));
    }

    if (match[1]) {
      // [[Target]] or [[Target|Alias]]
      const target = match[1].trim();
      const alias = match[2]?.trim() || target;
      const a = el.createEl("a", {
        cls: "internal-link os-cell-link",
        text: alias,
        attr: {
          "data-href": target,
          href: target,
        },
      });
      a.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        void app.workspace.openLinkText(
          target,
          sourcePath,
          evt.metaKey || evt.ctrlKey,
        );
      });
      a.addEventListener("mouseenter", (evt) => {
        app.workspace.trigger("hover-link", {
          event: evt,
          source: "sheets",
          hoverParent: el,
          targetEl: a,
          linktext: target,
          sourcePath,
        });
      });
    } else if (match[3] && match[4]) {
      // [label](https://...)
      const url = match[4];
      const a = el.createEl("a", {
        cls: "external-link os-cell-link",
        text: match[3],
        attr: {
          href: url,
          target: "_blank",
          rel: "noopener noreferrer",
        },
      });
      a.addEventListener("click", (evt) => {
        evt.stopPropagation();
      });
    } else if (match[5]) {
      const url = match[5];
      const a = el.createEl("a", {
        cls: "external-link os-cell-link",
        text: url,
        attr: {
          href: url,
          target: "_blank",
          rel: "noopener noreferrer",
        },
      });
      a.addEventListener("click", (evt) => {
        evt.stopPropagation();
      });
    }

    lastIdx = LINK_TOKEN_RE.lastIndex;
  }

  if (lastIdx < text.length) {
    el.appendText(text.slice(lastIdx));
  }
}
