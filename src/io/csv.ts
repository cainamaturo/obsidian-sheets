import {
  formatCellValue,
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
} from "../model/document";
import type { CellRange, EvaluatedValue, SheetData } from "../model/types";

export type CsvDelimiter = "," | ";";

export function detectCsvDelimiter(text: string): CsvDelimiter {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  let commas = 0;
  let semis = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ",") commas++;
      else if (ch === ";") semis++;
    }
  }
  return semis > commas ? ";" : ",";
}

export function parseCsv(
  text: string,
  delimiter?: CsvDelimiter,
): string[][] {
  if (text === "") return [];
  const delim = delimiter ?? detectCsvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) i = 1;

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
      i++;
    } else if (ch === delim) {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && i + 1 < text.length && text[i + 1] === "\n") {
        i += 2;
      } else {
        i++;
      }
    } else {
      field += ch;
      i++;
    }
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function serializeCsv(
  rows: string[][],
  delimiter: CsvDelimiter = ",",
): string {
  return rows
    .map((row) =>
      row
        .map((field) => {
          if (
            field.includes(delimiter) ||
            field.includes('"') ||
            field.includes("\n") ||
            field.includes("\r")
          ) {
            return `"${field.replace(/"/g, '""')}"`;
          }
          return field;
        })
        .join(delimiter),
    )
    .join("\n");
}

export function sheetToCsv(
  sheet: SheetData,
  getValue: (row: number, col: number) => EvaluatedValue,
  formatOptions?: FormatOptions,
  opts?: { delimiter?: CsvDelimiter; range?: CellRange },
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

  const rows: string[][] = [];
  for (let r = bounds.start.row; r <= bounds.end.row; r++) {
    const outRow: string[] = [];
    for (let c = bounds.start.col; c <= bounds.end.col; c++) {
      const cell = sheet.cells[coordToAddress(r, c)];
      const fmt = resolveEffectiveFormat(cell?.s, getColumnMeta(sheet, c));
      const val = getValue(r, c);
      outRow.push(formatCellValue(val, fmt, formatOptions));
    }
    rows.push(outRow);
  }
  return serializeCsv(rows, opts?.delimiter ?? ",");
}

export function csvToSheet(
  text: string,
  sheetName = "Imported",
  opts?: { delimiter?: CsvDelimiter; boldHeader?: boolean },
): SheetData {
  const parsedRows = parseCsv(text, opts?.delimiter);
  const maxCol = parsedRows.reduce((m, r) => Math.max(m, r.length), 0);
  const sheet = createEmptySheet(sheetName, {
    rowCount: Math.max(50, parsedRows.length + 10),
    colCount: Math.max(8, maxCol),
    frozenRows: opts?.boldHeader && parsedRows.length > 1 ? 1 : 0,
  });

  for (let r = 0; r < parsedRows.length; r++) {
    const row = parsedRows[r]!;
    for (let c = 0; c < row.length; c++) {
      const raw = row[c] ?? "";
      const parsed = parseCellInput(raw);
      const isHeader = opts?.boldHeader && r === 0;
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
