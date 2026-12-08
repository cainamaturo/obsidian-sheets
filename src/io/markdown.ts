import {
  formatCellValue,
  resolveEffectiveAlign,
  resolveEffectiveFormat,
  type FormatOptions,
} from "../format/formatter";
import { parseCellInput } from "../format/parser";
import { coordToAddress, normalizeRange } from "../model/address";
import {
  createEmptySheet,
  getColumnMeta,
  getSheetUsedBounds,
  setCell,
  setColumnMeta,
} from "../model/document";
import type {
  CellAlign,
  CellRange,
  EvaluatedValue,
  SheetData,
} from "../model/types";

function escapeMarkdownCell(text: string): string {
  return text
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, "<br>");
}

function unescapeMarkdownCell(text: string): string {
  return text
    .trim()
    .replace(/\\\|/g, "|")
    .replace(/<br\s*\/?>/gi, "\n");
}

function alignToSeparator(align: CellAlign): string {
  if (align === "right") return "---:";
  if (align === "center") return ":---:";
  return ":---";
}

export function sheetToMarkdown(
  sheet: SheetData,
  getValue: (row: number, col: number) => EvaluatedValue,
  formatOptions?: FormatOptions,
  opts?: { range?: CellRange; includeFormulaNotes?: boolean },
): string {
  const bounds = opts?.range
    ? normalizeRange(opts.range)
    : (() => {
        const used = getSheetUsedBounds(sheet);
        if (used.maxRow < 0 || used.maxCol < 0) return null;
        return {
          start: { row: 0, col: 0 },
          end: { row: used.maxRow, col: used.maxCol },
        };
      })();

  if (!bounds) return "";

  const colCount = bounds.end.col - bounds.start.col + 1;
  const colAligns: CellAlign[] = [];

  for (let offset = 0; offset < colCount; offset++) {
    const c = bounds.start.col + offset;
    const colMeta = getColumnMeta(sheet, c);
    if (colMeta?.align) {
      colAligns.push(colMeta.align);
      continue;
    }
    // Infer alignment from first non-empty data row (or header if single row)
    let inferred: CellAlign = "left";
    const startSample =
      bounds.end.row > bounds.start.row ? bounds.start.row + 1 : bounds.start.row;
    for (let r = startSample; r <= bounds.end.row; r++) {
      const val = getValue(r, c);
      const cell = sheet.cells[coordToAddress(r, c)];
      if (val !== null || cell?.s?.align) {
        inferred = resolveEffectiveAlign(val, cell?.s, colMeta);
        break;
      }
    }
    colAligns.push(inferred);
  }

  const lines: string[] = [];
  const formulaNotes: string[] = [];

  for (let r = bounds.start.row; r <= bounds.end.row; r++) {
    const cells: string[] = [];
    for (let c = bounds.start.col; c <= bounds.end.col; c++) {
      const addr = coordToAddress(r, c);
      const cell = sheet.cells[addr];
      const fmt = resolveEffectiveFormat(cell?.s, getColumnMeta(sheet, c));
      const val = getValue(r, c);
      const formatted = formatCellValue(val, fmt, formatOptions);
      cells.push(escapeMarkdownCell(formatted));
      if (opts?.includeFormulaNotes && cell?.f) {
        formulaNotes.push(`- \`${addr}\`: \`${cell.f}\``);
      }
    }
    lines.push(`| ${cells.join(" | ")} |`);
    if (r === bounds.start.row) {
      lines.push(`| ${colAligns.map(alignToSeparator).join(" | ")} |`);
    }
  }

  if (formulaNotes.length > 0) {
    lines.push("", "<!-- Formulas", ...formulaNotes, "-->");
  }

  return lines.join("\n") + "\n";
}

function splitMarkdownRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "\\|";
      i++;
    } else if (ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function parseSeparatorAligns(line: string): CellAlign[] | null {
  const parts = splitMarkdownRow(line).map((p) => p.trim());
  if (parts.length === 0) return null;
  const aligns: CellAlign[] = [];
  for (const part of parts) {
    if (!/^:?-{3,}:?$/.test(part)) return null;
    const left = part.startsWith(":");
    const right = part.endsWith(":");
    if (left && right) aligns.push("center");
    else if (right) aligns.push("right");
    else aligns.push("left");
  }
  return aligns;
}

export function markdownToSheet(
  markdown: string,
  sheetName = "Table",
): SheetData | null {
  const lines = markdown.split(/\r?\n/);

  let headerIdx = -1;
  let aligns: CellAlign[] | null = null;
  for (let i = 0; i < lines.length - 1; i++) {
    const headerLine = lines[i]!;
    const sepLine = lines[i + 1]!;
    if (!headerLine.includes("|") || !sepLine.includes("|")) continue;
    const parsedAligns = parseSeparatorAligns(sepLine);
    if (parsedAligns) {
      headerIdx = i;
      aligns = parsedAligns;
      break;
    }
  }

  if (headerIdx === -1 || !aligns) return null;

  const rawRows: string[][] = [
    splitMarkdownRow(lines[headerIdx]!).map(unescapeMarkdownCell),
  ];

  for (let i = headerIdx + 2; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim() || !line.includes("|")) break;
    rawRows.push(splitMarkdownRow(line).map(unescapeMarkdownCell));
  }

  const colCount = Math.max(
    aligns.length,
    ...rawRows.map((r) => r.length),
  );
  const sheet = createEmptySheet(sheetName, {
    rowCount: Math.max(50, rawRows.length + 10),
    colCount: Math.max(8, colCount),
    frozenRows: rawRows.length > 1 ? 1 : 0,
  });

  for (let c = 0; c < aligns.length; c++) {
    const align = aligns[c];
    if (align && align !== "left") {
      setColumnMeta(sheet, c, { align });
    }
  }

  for (let r = 0; r < rawRows.length; r++) {
    const row = rawRows[r]!;
    for (let c = 0; c < row.length; c++) {
      const parsed = parseCellInput(row[c] ?? "");
      const isHeader = r === 0;
      const style =
        isHeader || parsed.inferredFormat
          ? {
              ...(isHeader ? { bold: true } : {}),
              ...(parsed.inferredFormat ? { format: parsed.inferredFormat } : {}),
            }
          : undefined;
      setCell(sheet, r, c, {
        v: parsed.v,
        f: parsed.f,
        s: style,
      });
    }
  }

  return sheet;
}
