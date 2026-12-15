import { strFromU8, unzipSync } from "fflate";
import { addressToCoord, MAX_COLS, MAX_ROWS, parseRangeAddress } from "../../model/address";
import { createEmptySheet, setCell, setColumnMeta } from "../../model/document";
import { serializeSheetMerges } from "../../model/merges";
import type { CellRange, CellStyle, SheetData } from "../../model/types";
import type { ImportOptions } from "./types";
import { decodeXmlEntities, readAttr } from "./xml";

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

export function parseXlsx(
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
