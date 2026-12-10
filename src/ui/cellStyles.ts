import {
  isSemanticColor,
  type BorderEdge,
  type BorderStyleKind,
  type CellStyle,
} from "../model/types";
import { colorValueToCssVar } from "./pickers";

const BORDER_WIDTH_MAP: Record<BorderStyleKind, string> = {
  thin: "1px",
  medium: "2px",
  dashed: "1px",
  dotted: "1px",
  double: "3px",
};

const BORDER_CSS_STYLE_MAP: Record<BorderStyleKind, string> = {
  thin: "solid",
  medium: "solid",
  dashed: "dashed",
  dotted: "dotted",
  double: "double",
};

function formatBorderCss(edge: BorderEdge): string {
  const w = BORDER_WIDTH_MAP[edge.style];
  const st = BORDER_CSS_STYLE_MAP[edge.style];
  const color = colorValueToCssVar(edge.color) || "var(--text-normal)";
  return `${w} ${st} ${color}`;
}

export function fontFamilyToCss(font: string | undefined): string {
  if (!font) return "";
  if (font === "sans") return "var(--font-interface)";
  if (font === "serif") return 'Georgia, "Times New Roman", serif';
  if (font === "mono") return "var(--font-monospace)";
  return `"${font}", var(--font-text)`;
}

/**
 * Applies semantic or custom hex colors, font family, font size, vertical alignment,
 * and custom borders to a grid cell or embedded table cell via CSS classes + custom properties.
 */
export function applyCellVisualStyles(
  el: HTMLElement,
  style: CellStyle | undefined,
): void {
  const props: Record<string, string> = {
    "--os-custom-bg": "",
    "--os-custom-fg": "",
    "--os-font-family": "",
    "--os-font-size": "",
    "--os-bt": "",
    "--os-br": "",
    "--os-bb": "",
    "--os-bl": "",
  };

  if (style?.bold) el.addClass("os-bold");
  if (style?.italic) el.addClass("os-italic");
  if (style?.strike) el.addClass("os-strike");
  if (style?.code) el.addClass("os-code");
  if (style?.vAlign) el.addClass(`os-valign-${style.vAlign}`);

  if (style?.fontFamily) {
    el.addClass("os-has-font-family");
    props["--os-font-family"] = fontFamilyToCss(style.fontFamily);
  }

  if (style?.fontSize) {
    el.addClass("os-has-font-size");
    props["--os-font-size"] = `${style.fontSize}px`;
  }

  if (style?.bg) {
    if (isSemanticColor(style.bg)) {
      el.addClass(`os-bg-${style.bg}`);
    } else {
      el.addClass("os-bg-custom");
      props["--os-custom-bg"] = style.bg;
    }
  }

  if (style?.fg) {
    if (isSemanticColor(style.fg)) {
      el.addClass(`os-fg-${style.fg}`);
    } else {
      el.addClass("os-fg-custom");
      props["--os-custom-fg"] = style.fg;
    }
  }

  if (style?.borders) {
    if (style.borders.top) {
      el.addClass("os-bt");
      props["--os-bt"] = formatBorderCss(style.borders.top);
    }
    if (style.borders.right) {
      el.addClass("os-br");
      props["--os-br"] = formatBorderCss(style.borders.right);
    }
    if (style.borders.bottom) {
      el.addClass("os-bb");
      props["--os-bb"] = formatBorderCss(style.borders.bottom);
    }
    if (style.borders.left) {
      el.addClass("os-bl");
      props["--os-bl"] = formatBorderCss(style.borders.left);
    }
  }

  el.setCssProps(props);
}
