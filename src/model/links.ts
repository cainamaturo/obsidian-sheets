import type { WorkbookData } from "./types";

const WIKILINK_RE = /!?\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
const MD_LINK_RE = /(!?)\[[^\]\n]+\]\(([^)\n]+)\)/g;
const EXTERNAL_SCHEME_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/**
 * Extracts internal Obsidian linkpaths (wikilinks and relative Markdown links)
 * from a single cell string. External URLs (`https://`, `mailto:`, etc.) and
 * heading-only anchors (`#section`) are ignored.
 */
export function extractCellLinks(text: string): string[] {
  if (!text || (!text.includes("[[") && !text.includes("]("))) {
    return [];
  }

  const found: string[] = [];

  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(text)) !== null) {
    const target = m[1]?.trim();
    if (target) found.push(target);
  }

  // Strip wikilinks before scanning Markdown links so nested brackets don't double-match
  const withoutWiki = text.replace(WIKILINK_RE, "");
  MD_LINK_RE.lastIndex = 0;
  while ((m = MD_LINK_RE.exec(withoutWiki)) !== null) {
    if (m[1] === "!") continue;
    const rawHref = m[2]?.trim() ?? "";
    if (!rawHref || EXTERNAL_SCHEME_RE.test(rawHref)) continue;
    const withoutAnchor = rawHref.split("#")[0]?.trim() ?? "";
    if (!withoutAnchor) continue;
    try {
      found.push(decodeURIComponent(withoutAnchor));
    } catch {
      found.push(withoutAnchor);
    }
  }

  return found;
}

/**
 * Extracts deduplicated internal linkpaths across all sheets and cells of a workbook.
 */
export function extractWorkbookLinks(workbook: WorkbookData): string[] {
  const unique = new Set<string>();
  for (const sheet of workbook.sheets) {
    for (const cell of Object.values(sheet.cells)) {
      if (typeof cell.v !== "string") continue;
      for (const link of extractCellLinks(cell.v)) {
        unique.add(link);
      }
    }
  }
  return Array.from(unique);
}
