import { strFromU8, unzipSync } from "fflate";
import { parseCellInput } from "../format/parser";
import { addressToCoord, MAX_COLS, MAX_ROWS, parseRangeAddress } from "../model/address";
import { createEmptySheet, setCell, setColumnMeta } from "../model/document";
import { serializeSheetMerges } from "../model/merges";
import { convertLegacyFortuneSheet, parseWorkbookJson } from "../model/schema";
import type { CellData, CellRange, CellStyle, SheetData } from "../model/types";
import { parseCsv } from "./csv";
import { markdownToSheet } from "./markdown";

export type ImportFormat =
  | "csv"
  | "tsv"
  | "txt"
  | "xlsx"
  | "ods"
  | "md"
  | "html"
  | "json"
  | "sheet";

export type ImportDelimiter = "auto" | "," | ";" | "\t" | "|";

export interface ImportOptions {
  format?: ImportFormat;
  delimiter?: ImportDelimiter;
  boldHeader?: boolean;
  freezeFirstRow?: boolean;
  importFormulas?: boolean;
  decimalSep?: "." | ",";
  /** Optional 0-based sheet/table indices to keep; omit to import all. */
  selectedIndices?: number[];
}

export interface ImportResult {
  format: ImportFormat;
  sheets: SheetData[];
  /** Non-fatal warnings (e.g. skipped empty tables or trimmed excess rows). */
  warnings: string[];
}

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

// ---------------------------------------------------------------------------
// OOXML Excel (.xlsx) parser via fflate
// ---------------------------------------------------------------------------

interface XlsxStyleInfo {
  bold?: boolean;
  italic?: boolean;
  isDate?: boolean;
  isPercent?: boolean;
  currency?: string;
  decimals?: number;
}

function detectXlsxCurrency(numFmtId: number, fmtCode: string): string | undefined {
  if (/R\$|BRL/i.test(fmtCode)) return "BRL";
  if (/€|EUR/i.test(fmtCode)) return "EUR";
  if (/£|GBP/i.test(fmtCode)) return "GBP";
  if (/¥|JPY/i.test(fmtCode)) return "JPY";
  const isoMatch = /\[\$([A-Z]{3})\b/i.exec(fmtCode);
  if (isoMatch?.[1]) return isoMatch[1].toUpperCase();
  if (
    fmtCode.includes("$") ||
    (numFmtId >= 5 && numFmtId <= 8) ||
    numFmtId === 42 ||
    numFmtId === 44
  ) {
    return "USD";
  }
  return undefined;
}

function parseXlsx(
  bytes: Uint8Array,
  baseName: string,
  options: ImportOptions | undefined,
  warnings: string[],
): SheetData[] {
  let archive: Record<string, Uint8Array>;
  try {
    archive = unzipSync(bytes);
  } catch {
    warnings.push("Invalid or corrupted .xlsx archive.");
    return [];
  }

  const archiveKeys = Object.keys(archive);
  const readEntry = (path: string): string | null => {
    const norm = path.replace(/^\/+/, "");
    const direct = archive[norm];
    if (direct) return strFromU8(direct);
    const lower = norm.toLowerCase();
    const matchKey = archiveKeys.find((k) => k.toLowerCase() === lower);
    const matched = matchKey ? archive[matchKey] : undefined;
    return matched ? strFromU8(matched) : null;
  };

  const sharedStrings = parseXlsxSharedStrings(readEntry("xl/sharedStrings.xml"));
  const styles = parseXlsxStyles(readEntry("xl/styles.xml"));
  const rels = parseXlsxRels(readEntry("xl/_rels/workbook.xml.rels"));
  const wbXml = readEntry("xl/workbook.xml");

  const sheetEntries: Array<{ name: string; target: string }> = [];
  if (wbXml) {
    const sheetTagRe = /<sheet\b([^>]*)\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = sheetTagRe.exec(wbXml)) !== null) {
      const attrs = m[1] ?? "";
      const name = decodeXmlEntities(readAttr(attrs, "name") || `Sheet ${sheetEntries.length + 1}`);
      const rId = readAttr(attrs, "r:id") || readAttr(attrs, "id");
      const relTarget = rId ? rels.get(rId) : undefined;
      const target = relTarget
        ? relTarget.startsWith("xl/") || relTarget.startsWith("/")
          ? relTarget.replace(/^\/+/, "")
          : `xl/${relTarget}`
        : `xl/worksheets/sheet${sheetEntries.length + 1}.xml`;
      sheetEntries.push({ name, target });
    }
  }

  if (sheetEntries.length === 0) {
    // Fallback: scan xl/worksheets/sheet*.xml directly
    for (const k of Object.keys(archive).sort()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(k)) {
        sheetEntries.push({ name: `${baseName} ${sheetEntries.length + 1}`, target: k });
      }
    }
  }

  const importFormulas = options?.importFormulas !== false;
  const outSheets: SheetData[] = [];

  for (const entry of sheetEntries) {
    const xml = readEntry(entry.target);
    if (!xml) continue;
    outSheets.push(
      parseXlsxWorksheet(xml, entry.name, sharedStrings, styles, importFormulas),
    );
  }

  return outSheets;
}

function parseXlsxSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const body = m[1] ?? "";
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(body)) !== null) {
      parts.push(decodeXmlEntities(tm[1] ?? ""));
    }
    out.push(parts.join(""));
  }
  return out;
}

function parseXlsxRels(xml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!xml) return map;
  const relRe = /<Relationship\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = relRe.exec(xml)) !== null) {
    const attrs = m[1] ?? "";
    const id = readAttr(attrs, "Id");
    const target = readAttr(attrs, "Target");
    if (id && target) map.set(id, target);
  }
  return map;
}

function parseXlsxStyles(xml: string | null): XlsxStyleInfo[] {
  if (!xml) return [];
  const customFmts = new Map<number, string>();
  const numFmtRe = /<numFmt\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = numFmtRe.exec(xml)) !== null) {
    const attrs = m[1] ?? "";
    const id = Number.parseInt(readAttr(attrs, "numFmtId"), 10);
    const code = decodeXmlEntities(readAttr(attrs, "formatCode"));
    if (Number.isFinite(id) && code) customFmts.set(id, code);
  }

  const fonts: Array<{ bold?: boolean; italic?: boolean }> = [];
  const fontsBlock = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/i.exec(xml)?.[1] ?? "";
  const fontRe = /<font\b[^>]*>([\s\S]*?)<\/font>/gi;
  while ((m = fontRe.exec(fontsBlock)) !== null) {
    const body = m[1] ?? "";
    fonts.push({
      bold: /<b(?:\s+val="(?:1|true)")?\s*\/?>/i.test(body),
      italic: /<i(?:\s+val="(?:1|true)")?\s*\/?>/i.test(body),
    });
  }

  const xfs: XlsxStyleInfo[] = [];
  const cellXfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i.exec(xml)?.[1] ?? "";
  const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/gi;
  while ((m = xfRe.exec(cellXfsBlock)) !== null) {
    const attrs = m[1] ?? "";
    const fontId = Number.parseInt(readAttr(attrs, "fontId") || "0", 10);
    const numFmtId = Number.parseInt(readAttr(attrs, "numFmtId") || "0", 10);
    const f = fonts[fontId];
    const fmtCode = customFmts.get(numFmtId) ?? "";
    const strippedFmt = fmtCode.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
    const isBuiltinDate =
      (numFmtId >= 14 && numFmtId <= 22) || (numFmtId >= 45 && numFmtId <= 47);
    const isCustomDate = fmtCode !== "" && /[ymd]/i.test(strippedFmt);
    const isPercent = numFmtId === 9 || numFmtId === 10 || fmtCode.includes("%");
    const currency =
      !isBuiltinDate && !isCustomDate && !isPercent
        ? detectXlsxCurrency(numFmtId, fmtCode)
        : undefined;
    const decMatch = /\.([0#]+)/.exec(strippedFmt);
    const decimals = decMatch ? Math.min(6, decMatch[1]!.length) : undefined;
    xfs.push({
      bold: f?.bold,
      italic: f?.italic,
      isDate: isBuiltinDate || isCustomDate,
      isPercent,
      currency,
      decimals,
    });
  }
  return xfs;
}

function excelSerialToIsoDate(serial: number): string {
  // Excel 1900 epoch (adjusting for Lotus 1-2-3 leap-year bug at serial 60)
  const adjusted = serial > 59 ? serial - 1 : serial;
  const ms = Date.UTC(1899, 11, 31) + Math.round(adjusted * 86_400_000);
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

function parseXlsxWorksheet(
  xml: string,
  sheetName: string,
  sharedStrings: string[],
  styles: XlsxStyleInfo[],
  importFormulas: boolean,
): SheetData {
  const sheet = createEmptySheet(sheetName, { rowCount: 10, colCount: 5 });

  // Column widths
  const colRe = /<col\b([^>]*)\/?>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = colRe.exec(xml)) !== null) {
    const attrs = cm[1] ?? "";
    const min = Number.parseInt(readAttr(attrs, "min"), 10);
    const max = Number.parseInt(readAttr(attrs, "max"), 10);
    const widthChars = Number.parseFloat(readAttr(attrs, "width"));
    if (Number.isFinite(min) && Number.isFinite(max) && Number.isFinite(widthChars)) {
      const px = Math.round(Math.max(48, Math.min(600, widthChars * 7.5)));
      for (let c = Math.max(0, min - 1); c < Math.min(max, MAX_COLS); c++) {
        setColumnMeta(sheet, c, { width: px });
      }
    }
  }

  // Cells: <c r="A1" t="s" s="1">...</c> (non-greedy attrs so self-closing <c .../> never swallows the next cell)
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
  let m: RegExpExecArray | null;
  let maxRow = 0;
  let maxCol = 0;

  while ((m = cellRe.exec(xml)) !== null) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    if (!body) continue;

    const ref = readAttr(attrs, "r");
    const coord = ref ? addressToCoord(ref) : null;
    if (!coord || coord.row >= MAX_ROWS || coord.col >= MAX_COLS) continue;

    const type = readAttr(attrs, "t");
    const styleIdx = Number.parseInt(readAttr(attrs, "s") || "-1", 10);
    const stInfo = styleIdx >= 0 ? styles[styleIdx] : undefined;

    const cellStyle: CellStyle = {};
    if (stInfo?.bold) cellStyle.bold = true;
    if (stInfo?.italic) cellStyle.italic = true;
    if (stInfo?.isPercent) {
      cellStyle.format = { type: "percent", decimals: stInfo.decimals ?? 1 };
    } else if (stInfo?.currency) {
      cellStyle.format = {
        type: "currency",
        currency: stInfo.currency,
        decimals: stInfo.decimals ?? 2,
      };
    }
    const s = Object.keys(cellStyle).length > 0 ? cellStyle : undefined;

    const fMatch = /<f\b[^/>]*>([\s\S]*?)<\/f>/i.exec(body);
    if (importFormulas && fMatch && fMatch[1]?.trim()) {
      const rawFormula = decodeXmlEntities(fMatch[1].trim());
      setCell(sheet, coord.row, coord.col, {
        f: rawFormula.startsWith("=") ? rawFormula : `=${rawFormula}`,
        s,
      });
      if (coord.row > maxRow) maxRow = coord.row;
      if (coord.col > maxCol) maxCol = coord.col;
      continue;
    }

    if (type === "inlineStr") {
      const tParts: string[] = [];
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(body)) !== null) {
        tParts.push(decodeXmlEntities(tm[1] ?? ""));
      }
      const txt = tParts.join("");
      if (txt !== "") {
        setCell(sheet, coord.row, coord.col, { v: txt, s });
        if (coord.row > maxRow) maxRow = coord.row;
        if (coord.col > maxCol) maxCol = coord.col;
      }
      continue;
    }

    const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
    if (!vMatch) continue;
    const rawV = decodeXmlEntities(vMatch[1] ?? "");

    if (type === "s") {
      const idx = Number.parseInt(rawV, 10);
      const str = sharedStrings[idx];
      if (str !== undefined && str !== "") {
        setCell(sheet, coord.row, coord.col, { v: str, s });
      }
    } else if (type === "b") {
      setCell(sheet, coord.row, coord.col, { v: rawV === "1" || rawV.toLowerCase() === "true", s });
    } else if (type === "str" || type === "e") {
      if (rawV !== "") setCell(sheet, coord.row, coord.col, { v: rawV, s });
    } else {
      const num = Number(rawV);
      if (Number.isFinite(num)) {
        if (stInfo?.isDate && num >= 1 && num < 2958466) {
          setCell(sheet, coord.row, coord.col, {
            v: excelSerialToIsoDate(num),
            s: { ...(s ?? {}), format: { type: "date" } },
          });
        } else {
          setCell(sheet, coord.row, coord.col, { v: num, s });
        }
      } else if (rawV !== "") {
        setCell(sheet, coord.row, coord.col, { v: rawV, s });
      }
    }

    if (coord.row > maxRow) maxRow = coord.row;
    if (coord.col > maxCol) maxCol = coord.col;
  }

  // Merged cells: <mergeCell ref="A1:C1"/>
  const parsedMerges: CellRange[] = [];
  const mergeRe = /<mergeCell\b([^>]*)\/?>/gi;
  while ((m = mergeRe.exec(xml)) !== null) {
    const ref = readAttr(m[1] ?? "", "ref");
    const r = ref ? parseRangeAddress(ref) : null;
    if (r && r.end.row < MAX_ROWS && r.end.col < MAX_COLS) {
      parsedMerges.push(r);
      if (r.end.row > maxRow) maxRow = r.end.row;
      if (r.end.col > maxCol) maxCol = r.end.col;
    }
  }
  const cleanMerges = serializeSheetMerges(parsedMerges);
  if (cleanMerges) sheet.merges = cleanMerges;

  sheet.rowCount = Math.min(MAX_ROWS, Math.max(10, maxRow + 3));
  sheet.colCount = Math.min(MAX_COLS, Math.max(5, maxCol + 1));
  return sheet;
}

// ---------------------------------------------------------------------------
// OpenDocument Spreadsheet (.ods) parser via fflate
// ---------------------------------------------------------------------------

function normalizeOdfFormula(raw: string): string {
  // ODF formulas look like "of:=SUM([.A1:.A5])" or "oooc:=SUM([.A1:.A5])"
  let body = raw.replace(/^[a-z0-9_-]+:/i, "").trim();
  if (!body.startsWith("=")) body = `=${body}`;
  // Strip [.A1:.B5] bracket/dot notation -> A1:B5
  body = body.replace(/\[\.?([A-Z$]+\d+(?::\.?[A-Z$]+\d+)?)\]/gi, (_, ref: string) =>
    ref.replace(/:\./g, ":"),
  );
  return body;
}

function parseOds(
  bytes: Uint8Array,
  baseName: string,
  options: ImportOptions | undefined,
  warnings: string[],
): SheetData[] {
  let archive: Record<string, Uint8Array>;
  try {
    archive = unzipSync(bytes);
  } catch {
    warnings.push("Invalid or corrupted .ods archive.");
    return [];
  }

  const contentBytes = archive["content.xml"];
  if (!contentBytes) {
    warnings.push("Missing content.xml in .ods file.");
    return [];
  }

  const xml = strFromU8(contentBytes);
  const importFormulas = options?.importFormulas !== false;
  const sheets: SheetData[] = [];

  const tableRe = /<table:table\b([^>]*)>([\s\S]*?)<\/table:table>/gi;
  let tm: RegExpExecArray | null;

  while ((tm = tableRe.exec(xml)) !== null) {
    const tAttrs = tm[1] ?? "";
    const tBody = tm[2] ?? "";
    const rawName = decodeXmlEntities(readAttr(tAttrs, "table:name"));
    const sheetName =
      rawName || (sheets.length === 0 ? baseName : `${baseName} ${sheets.length + 1}`);
    const sheet = createEmptySheet(sheetName, { rowCount: 10, colCount: 5 });

    const rowRe = /<table:table-row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-row>)/gi;
    let rm: RegExpExecArray | null;
    let rowIdx = 0;
    let maxRow = 0;
    let maxCol = 0;
    const odfMerges: CellRange[] = [];

    while ((rm = rowRe.exec(tBody)) !== null && rowIdx < MAX_ROWS) {
      const rAttrs = rm[1] ?? "";
      const rBody = rm[2] ?? "";
      const rowRepeat = Math.max(
        1,
        Number.parseInt(readAttr(rAttrs, "table:number-rows-repeated") || "1", 10),
      );

      // Parse cells in this row
      const parsedRowCells: Array<{
        col: number;
        repeat: number;
        value?: string | number | boolean;
        formula?: string;
        isPercent?: boolean;
        isDate?: boolean;
      }> = [];

      const cellRe =
        /<table:(?:table-cell|covered-table-cell)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:table-cell|covered-table-cell)>)/gi;
      let cm: RegExpExecArray | null;
      let colIdx = 0;

      while ((cm = cellRe.exec(rBody)) !== null && colIdx < MAX_COLS) {
        const cAttrs = cm[1] ?? "";
        const cBody = cm[2] ?? "";
        const colRepeat = Math.max(
          1,
          Number.parseInt(readAttr(cAttrs, "table:number-columns-repeated") || "1", 10),
        );

        const formulaAttr = readAttr(cAttrs, "table:formula");
        const valType = readAttr(cAttrs, "office:value-type");
        const numVal = readAttr(cAttrs, "office:value");
        const dateVal = readAttr(cAttrs, "office:date-value");
        const boolVal = readAttr(cAttrs, "office:boolean-value");
        const colSpan = Math.max(
          1,
          Number.parseInt(readAttr(cAttrs, "table:number-columns-spanned") || "1", 10),
        );
        const rowSpan = Math.max(
          1,
          Number.parseInt(readAttr(cAttrs, "table:number-rows-spanned") || "1", 10),
        );
        if (colSpan > 1 || rowSpan > 1) {
          const endR = Math.min(MAX_ROWS - 1, rowIdx + rowSpan - 1);
          const endC = Math.min(MAX_COLS - 1, colIdx + colSpan - 1);
          odfMerges.push({
            start: { row: rowIdx, col: colIdx },
            end: { row: endR, col: endC },
          });
          if (endR > maxRow) maxRow = endR;
          if (endC > maxCol) maxCol = endC;
        }

        const pTexts: string[] = [];
        const pRe = /<text:p\b[^>]*>([\s\S]*?)<\/text:p>/gi;
        let pm: RegExpExecArray | null;
        while ((pm = pRe.exec(cBody)) !== null) {
          pTexts.push(decodeXmlEntities((pm[1] ?? "").replace(/<[^>]+>/g, "")));
        }
        const textContent = pTexts.join(" ").trim();

        const hasData =
          Boolean(formulaAttr) ||
          Boolean(numVal) ||
          Boolean(dateVal) ||
          Boolean(boolVal) ||
          textContent !== "";

        if (hasData) {
          const cappedRepeat = Math.min(colRepeat, MAX_COLS - colIdx, 256);
          if (importFormulas && formulaAttr) {
            parsedRowCells.push({
              col: colIdx,
              repeat: cappedRepeat,
              formula: normalizeOdfFormula(decodeXmlEntities(formulaAttr)),
            });
          } else if (
            (valType === "float" || valType === "currency" || valType === "percentage") &&
            numVal !== ""
          ) {
            const n = Number(numVal);
            if (Number.isFinite(n)) {
              parsedRowCells.push({
                col: colIdx,
                repeat: cappedRepeat,
                value: n,
                isPercent: valType === "percentage",
              });
            }
          } else if (valType === "date" && dateVal) {
            parsedRowCells.push({
              col: colIdx,
              repeat: cappedRepeat,
              value: dateVal.slice(0, 10),
              isDate: true,
            });
          } else if (valType === "boolean" && boolVal) {
            parsedRowCells.push({
              col: colIdx,
              repeat: cappedRepeat,
              value: boolVal.toLowerCase() === "true",
            });
          } else if (textContent !== "") {
            parsedRowCells.push({
              col: colIdx,
              repeat: cappedRepeat,
              value: textContent,
            });
          }
        }

        colIdx += colRepeat;
      }

      if (parsedRowCells.length === 0) {
        // Empty repeated rows (e.g. LibreOffice trailing 1,048,576 empty rows) — skip safely!
        rowIdx = Math.min(MAX_ROWS, rowIdx + rowRepeat);
        continue;
      }

      const cappedRowRepeat = Math.min(rowRepeat, MAX_ROWS - rowIdx, 256);
      for (let rr = 0; rr < cappedRowRepeat; rr++) {
        const targetRow = rowIdx + rr;
        for (const item of parsedRowCells) {
          for (let cc = 0; cc < item.repeat; cc++) {
            const targetCol = item.col + cc;
            const style: CellStyle | undefined = item.isPercent
              ? { format: { type: "percent", decimals: 1 } }
              : item.isDate
                ? { format: { type: "date" } }
                : undefined;
            if (item.formula) {
              setCell(sheet, targetRow, targetCol, { f: item.formula, s: style });
            } else if (item.value !== undefined) {
              setCell(sheet, targetRow, targetCol, { v: item.value, s: style });
            }
            if (targetRow > maxRow) maxRow = targetRow;
            if (targetCol > maxCol) maxCol = targetCol;
          }
        }
      }
      rowIdx += cappedRowRepeat;
    }

    const cleanOdfMerges = serializeSheetMerges(odfMerges);
    if (cleanOdfMerges) sheet.merges = cleanOdfMerges;

    sheet.rowCount = Math.min(MAX_ROWS, Math.max(10, maxRow + 3));
    sheet.colCount = Math.min(MAX_COLS, Math.max(5, maxCol + 1));
    sheets.push(sheet);
  }

  return sheets;
}

// ---------------------------------------------------------------------------
// Minimal XML attribute & entity helpers
// ---------------------------------------------------------------------------

function readAttr(attrs: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2] ?? "") : "";
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&amp;/g, "&");
}
