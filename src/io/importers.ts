import { strFromU8 } from "fflate";
import { parseCellInput } from "../format/parser";
import { MAX_COLS, MAX_ROWS } from "../model/address";
import { createEmptySheet, setCell } from "../model/document";
import { convertLegacyFortuneSheet, parseWorkbookJson } from "../model/schema";
import type { CellData, SheetData } from "../model/types";
import { parseCsv } from "./csv";
import { parseOds } from "./import/ods";
import type {
  ImportDelimiter,
  ImportFormat,
  ImportOptions,
  ImportResult,
} from "./import/types";
import { parseXlsx } from "./import/xlsx";
import { decodeXmlEntities } from "./import/xml";
import { markdownToSheet } from "./markdown";

export type {
  ImportDelimiter,
  ImportFormat,
  ImportOptions,
  ImportResult,
} from "./import/types";

export function detectImportFormat(fileName: string): ImportFormat {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "csv":
      return "csv";
    case "tsv":
      return "tsv";
    case "txt":
      return "txt";
    case "xlsx":
      return "xlsx";
    case "ods":
      return "ods";
    case "md":
    case "markdown":
      return "md";
    case "html":
    case "htm":
      return "html";
    case "json":
      return "json";
    case "sheet":
      return "sheet";
    default:
      return "csv";
  }
}

export function importSpreadsheetFile(
  fileName: string,
  bytes: Uint8Array,
  options?: ImportOptions,
): ImportResult {
  const format = options?.format ?? detectImportFormat(fileName);
  const baseName = fileName.replace(/\.[^.]+$/, "").trim() || "Imported";
  const warnings: string[] = [];

  let sheets: SheetData[] = [];
  if (format === "xlsx") {
    sheets = parseXlsx(bytes, baseName, options, warnings);
  } else if (format === "ods") {
    sheets = parseOds(bytes, baseName, options, warnings);
  } else {
    const text = decodeText(bytes);
    if (format === "csv" || format === "tsv" || format === "txt") {
      sheets = [parseDelimited(text, baseName, format, options)];
    } else if (format === "md") {
      sheets = parseMarkdownTables(text, baseName, options);
    } else if (format === "html") {
      sheets = parseHtmlTables(text, baseName, options);
    } else if (format === "json" || format === "sheet") {
      sheets = parseJsonOrSheet(text, baseName, options);
    }
  }

  if (options?.selectedIndices && options.selectedIndices.length > 0) {
    const wanted = new Set(options.selectedIndices);
    const filtered = sheets.filter((_, idx) => wanted.has(idx));
    if (filtered.length > 0) sheets = filtered;
  }

  if (options?.freezeFirstRow) {
    for (const s of sheets) {
      if (s.rowCount > 1) s.frozenRows = 1;
    }
  }

  if (options?.boldHeader) {
    for (const s of sheets) {
      for (let c = 0; c < s.colCount; c++) {
        const addr = `${colToLetters(c)}1`;
        const cell = s.cells[addr];
        if (cell) {
          cell.s = { ...(cell.s ?? {}), bold: true };
        }
      }
    }
  }

  return { format, sheets, warnings };
}

function decodeText(bytes: Uint8Array): string {
  const text = strFromU8(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function colToLetters(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function detectDelimiter(text: string, format: "csv" | "tsv" | "txt"): string {
  if (format === "tsv") return "\t";
  const sample = text.split(/\r?\n/).slice(0, 8).join("\n");
  const candidates = format === "txt" ? ["\t", "|", ",", ";"] : [",", ";", "\t", "|"];
  let best = candidates[0]!;
  let bestScore = 0;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < sample.length; i++) {
      const ch = sample[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && ch === delim) count++;
    }
    if (count > bestScore) {
      bestScore = count;
      best = delim;
    }
  }
  return best;
}

function parseDelimited(
  text: string,
  sheetName: string,
  format: "csv" | "tsv" | "txt",
  options?: ImportOptions,
): SheetData {
  const delim =
    options?.delimiter && options.delimiter !== "auto"
      ? options.delimiter
      : detectDelimiter(text, format);
  const rows = parseCsv(text, delim);
  return matrixToSheet(rows, sheetName, {
    boldHeader: options?.boldHeader ?? true,
    decimalSep: options?.decimalSep ?? (delim === ";" ? "," : "."),
  });
}

function matrixToSheet(
  rows: string[][],
  sheetName: string,
  opts?: { boldHeader?: boolean; decimalSep?: "." | "," },
): SheetData {
  const rowCount = Math.min(MAX_ROWS, Math.max(10, rows.length + 2));
  let maxCols = 0;
  for (const r of rows) {
    if (r.length > maxCols) maxCols = r.length;
  }
  const colCount = Math.min(MAX_COLS, Math.max(5, maxCols));
  const sheet = createEmptySheet(sheetName, { rowCount, colCount });
  const parseOpts = opts?.decimalSep ? { decimalSep: opts.decimalSep } : undefined;

  for (let r = 0; r < Math.min(rows.length, MAX_ROWS); r++) {
    const row = rows[r]!;
    for (let c = 0; c < Math.min(row.length, MAX_COLS); c++) {
      const raw = row[c] ?? "";
      if (raw.trim() === "") continue;
      const parsed = parseCellInput(raw, parseOpts);
      const cell: CellData = {
        v: parsed.v,
        f: parsed.f,
        s: parsed.inferredFormat ? { format: parsed.inferredFormat } : undefined,
      };
      if (r === 0 && opts?.boldHeader) {
        cell.s = { ...(cell.s ?? {}), bold: true };
      }
      setCell(sheet, r, c, cell);
    }
  }
  return sheet;
}

function parseMarkdownTables(
  text: string,
  baseName: string,
  options?: ImportOptions,
): SheetData[] {
  const lines = text.split(/\r?\n/);
  const blocks: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (line.trim().includes("|")) {
      current.push(line);
    } else if (current.length > 0) {
      if (current.length >= 2) blocks.push(current.join("\n"));
      current = [];
    }
  }
  if (current.length >= 2) blocks.push(current.join("\n"));

  const sheets: SheetData[] = [];
  for (const block of blocks) {
    const name = sheets.length === 0 ? baseName : `${baseName} ${sheets.length + 1}`;
    const parsed = markdownToSheet(block, name);
    if (parsed) {
      if (options?.boldHeader === false) {
        for (let c = 0; c < parsed.colCount; c++) {
          const cell = parsed.cells[`${colToLetters(c)}1`];
          if (cell?.s) delete cell.s.bold;
        }
      }
      sheets.push(parsed);
    }
  }
  return sheets;
}

function parseHtmlTables(
  html: string,
  baseName: string,
  options?: ImportOptions,
): SheetData[] {
  const sheets: SheetData[] = [];
  const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let match: RegExpExecArray | null;

  while ((match = tableRe.exec(html)) !== null) {
    const tableBody = match[1] ?? "";
    const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    const rows: Array<Array<{ text: string; isHeader: boolean }>> = [];
    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRe.exec(tableBody)) !== null) {
      const rowHtml = rowMatch[1] ?? "";
      const cellRe = /<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi;
      const rowCells: Array<{ text: string; isHeader: boolean }> = [];
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRe.exec(rowHtml)) !== null) {
        const tag = (cellMatch[1] ?? "td").toLowerCase();
        const inner = decodeXmlEntities(
          (cellMatch[2] ?? "")
            .replace(/<br\s*\/?>/gi, " ")
            .replace(/<[^>]+>/g, ""),
        ).trim();
        rowCells.push({ text: inner, isHeader: tag === "th" });
      }
      if (rowCells.length > 0) rows.push(rowCells);
    }

    if (rows.length === 0) continue;
    let maxCols = 0;
    for (const r of rows) if (r.length > maxCols) maxCols = r.length;
    const name = sheets.length === 0 ? baseName : `${baseName} ${sheets.length + 1}`;
    const sheet = createEmptySheet(name, {
      rowCount: Math.min(MAX_ROWS, Math.max(10, rows.length + 2)),
      colCount: Math.min(MAX_COLS, Math.max(5, maxCols)),
    });

    const parseOpts = options?.decimalSep
      ? { decimalSep: options.decimalSep }
      : undefined;
    for (let r = 0; r < Math.min(rows.length, MAX_ROWS); r++) {
      const row = rows[r]!;
      for (let c = 0; c < Math.min(row.length, MAX_COLS); c++) {
        const entry = row[c]!;
        if (!entry.text) continue;
        const parsed = parseCellInput(entry.text, parseOpts);
        const cell: CellData = {
          v: parsed.v,
          f: parsed.f,
          s: parsed.inferredFormat ? { format: parsed.inferredFormat } : undefined,
        };
        if (entry.isHeader || (r === 0 && options?.boldHeader !== false)) {
          cell.s = { ...(cell.s ?? {}), bold: true };
        }
        setCell(sheet, r, c, cell);
      }
    }
    sheets.push(sheet);
  }

  return sheets;
}

function parseJsonOrSheet(
  text: string,
  baseName: string,
  options?: ImportOptions,
): SheetData[] {
  const wbResult = parseWorkbookJson(text);
  if (wbResult.ok) {
    return wbResult.workbook.sheets;
  }
  if (wbResult.kind === "legacy-fortunesheet" && wbResult.raw !== undefined) {
    return convertLegacyFortuneSheet(wbResult.raw).sheets;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed) || parsed.length === 0) return [];
  const list = parsed as unknown[];

  // 2D array: [["A", "B"], [1, 2]]
  if (Array.isArray(list[0])) {
    const rows = list.map((row) =>
      Array.isArray(row)
        ? (row as unknown[]).map((v) =>
            v == null
              ? ""
              : typeof v === "string" || typeof v === "number" || typeof v === "boolean"
                ? String(v)
                : JSON.stringify(v),
          )
        : [],
    );
    return [matrixToSheet(rows, baseName, { boldHeader: options?.boldHeader ?? true })];
  }

  // Array of objects: [{ Date: "...", Amount: 120 }, ...]
  const keys: string[] = [];
  const keySet = new Set<string>();
  for (const item of list) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const k of Object.keys(item)) {
        if (!keySet.has(k)) {
          keySet.add(k);
          keys.push(k);
        }
      }
    }
  }
  if (keys.length === 0) return [];

  const sheet = createEmptySheet(baseName, {
    rowCount: Math.min(MAX_ROWS, Math.max(10, list.length + 3)),
    colCount: Math.min(MAX_COLS, Math.max(5, keys.length)),
  });
  for (let c = 0; c < Math.min(keys.length, MAX_COLS); c++) {
    setCell(sheet, 0, c, {
      v: keys[c]!,
      s: options?.boldHeader === false ? undefined : { bold: true },
    });
  }
  for (let r = 0; r < Math.min(list.length, MAX_ROWS - 1); r++) {
    const item = list[r];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    for (let c = 0; c < Math.min(keys.length, MAX_COLS); c++) {
      const val = rec[keys[c]!];
      if (val === null || val === undefined || val === "") continue;
      if (typeof val === "number" && Number.isFinite(val)) {
        setCell(sheet, r + 1, c, { v: val });
      } else if (typeof val === "boolean") {
        setCell(sheet, r + 1, c, { v: val });
      } else if (typeof val === "string") {
        setCell(sheet, r + 1, c, parseCellInput(val));
      } else {
        setCell(sheet, r + 1, c, { v: JSON.stringify(val) });
      }
    }
  }
  return [sheet];
}
