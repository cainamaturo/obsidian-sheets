import { strToU8, zipSync, type Zippable } from "fflate";
import {
  formatCellValue,
  resolveEffectiveAlign,
  resolveEffectiveFormat,
  type FormatOptions,
} from "../format/formatter";
import { colIndexToLabel, coordToAddress } from "../model/address";
import {
  DEFAULT_COL_WIDTH,
  getColumnMeta,
  getSheetUsedBounds,
} from "../model/document";
import { parseSheetMerges } from "../model/merges";
import {
  isCellError,
  type CellAlign,
  type CellRange,
  type EvaluatedValue,
  type SheetData,
  type WorkbookData,
} from "../model/types";
import { serializeTsv } from "./tsv";

type ValueGetter = (sheet: SheetData, row: number, col: number) => EvaluatedValue;

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function getDisplayMatrix(
  sheet: SheetData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
): { rows: string[][]; aligns: CellAlign[]; maxRow: number; maxCol: number } {
  const { maxRow, maxCol } = getSheetUsedBounds(sheet);
  if (maxRow < 0 || maxCol < 0) {
    return { rows: [], aligns: [], maxRow: -1, maxCol: -1 };
  }
  const aligns: CellAlign[] = [];
  for (let c = 0; c <= maxCol; c++) {
    const colMeta = getColumnMeta(sheet, c);
    if (colMeta?.align) {
      aligns.push(colMeta.align);
    } else {
      const sampleRow = maxRow > 0 ? 1 : 0;
      const val = getValue(sheet, sampleRow, c);
      const cell = sheet.cells[coordToAddress(sampleRow, c)];
      aligns.push(resolveEffectiveAlign(val, cell?.s, colMeta));
    }
  }

  const rows: string[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const out: string[] = [];
    for (let c = 0; c <= maxCol; c++) {
      const cell = sheet.cells[coordToAddress(r, c)];
      const fmt = resolveEffectiveFormat(cell?.s, getColumnMeta(sheet, c));
      out.push(formatCellValue(getValue(sheet, r, c), fmt, formatOptions));
    }
    rows.push(out);
  }
  return { rows, aligns, maxRow, maxCol };
}

export function sheetToTsv(
  sheet: SheetData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
): string {
  const { rows } = getDisplayMatrix(sheet, getValue, formatOptions);
  return rows.length > 0 ? serializeTsv(rows) + "\n" : "";
}

/**
 * Clean JSON export: row objects keyed by first-row header labels (or column letters).
 */
export function sheetToJson(
  sheet: SheetData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
): string {
  const { maxRow, maxCol } = getSheetUsedBounds(sheet);
  if (maxRow < 0 || maxCol < 0) return "[]\n";

  const keys: string[] = [];
  const usedKeys = new Set<string>();
  const hasHeaderRow = maxRow >= 1;

  for (let c = 0; c <= maxCol; c++) {
    const rawHeader = hasHeaderRow ? getValue(sheet, 0, c) : null;
    const base =
      typeof rawHeader === "string" && rawHeader.trim()
        ? rawHeader.trim()
        : colIndexToLabel(c);
    let key = base;
    let n = 2;
    while (usedKeys.has(key)) {
      key = `${base}_${n++}`;
    }
    usedKeys.add(key);
    keys.push(key);
  }

  const startRow = hasHeaderRow ? 1 : 0;
  const records: Array<Record<string, string | number | boolean | null>> = [];
  for (let r = startRow; r <= maxRow; r++) {
    const rec: Record<string, string | number | boolean | null> = {};
    let hasAny = false;
    for (let c = 0; c <= maxCol; c++) {
      const val = getValue(sheet, r, c);
      if (val !== null && val !== "") hasAny = true;
      if (isCellError(val)) {
        rec[keys[c]!] = val.code;
      } else if (typeof val === "number" || typeof val === "boolean") {
        rec[keys[c]!] = val;
      } else if (typeof val === "string") {
        const cell = sheet.cells[coordToAddress(r, c)];
        const fmt = resolveEffectiveFormat(cell?.s, getColumnMeta(sheet, c));
        rec[keys[c]!] = formatCellValue(val, fmt, formatOptions);
      } else {
        rec[keys[c]!] = null;
      }
    }
    if (hasAny) records.push(rec);
  }

  return JSON.stringify(records, null, 2) + "\n";
}

/**
 * Monospace aligned plain-text table export (.txt).
 */
export function sheetToPlainText(
  sheet: SheetData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
): string {
  const { rows, aligns } = getDisplayMatrix(sheet, getValue, formatOptions);
  if (rows.length === 0) return "";

  const colCount = aligns.length;
  const widths = new Array<number>(colCount).fill(3);
  for (const row of rows) {
    for (let c = 0; c < colCount; c++) {
      const cell = (row[c] ?? "").replace(/\r?\n/g, " ");
      if (cell.length > (widths[c] ?? 3)) widths[c] = Math.min(cell.length, 48);
    }
  }

  const formatRow = (row: string[]): string =>
    row
      .map((raw, c) => {
        const w = widths[c] ?? 3;
        const clean = raw.replace(/\r?\n/g, " ").slice(0, w);
        return aligns[c] === "right" ? clean.padStart(w) : clean.padEnd(w);
      })
      .join("  |  ");

  const lines: string[] = [];
  rows.forEach((row, idx) => {
    lines.push(formatRow(row));
    if (idx === 0 && rows.length > 1) {
      lines.push(widths.map((w) => "-".repeat(w)).join("--+--"));
    }
  });
  return lines.join("\n") + "\n";
}

/**
 * Standalone semantic HTML table export (.html).
 */
export function sheetToHtml(
  sheet: SheetData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
  title = sheet.name,
): string {
  const { rows, aligns } = getDisplayMatrix(sheet, getValue, formatOptions);
  const merges = parseSheetMerges(sheet);
  const anchorMap = new Map<string, CellRange>();
  const coveredSet = new Set<string>();
  for (const m of merges) {
    anchorMap.set(`${m.start.row},${m.start.col}`, m);
    for (let mr = m.start.row; mr <= m.end.row; mr++) {
      for (let mc = m.start.col; mc <= m.end.col; mc++) {
        if (mr === m.start.row && mc === m.start.col) continue;
        coveredSet.add(`${mr},${mc}`);
      }
    }
  }
  const bodyRows = rows
    .map((row, r) => {
      const tag = r === 0 && rows.length > 1 ? "th" : "td";
      const cells: string[] = [];
      row.forEach((val, c) => {
        const key = `${r},${c}`;
        if (coveredSet.has(key)) return;
        const m = anchorMap.get(key);
        const cs = m && m.end.col > c ? ` colspan="${m.end.col - c + 1}"` : "";
        const rs = m && m.end.row > r ? ` rowspan="${m.end.row - r + 1}"` : "";
        cells.push(
          `<${tag}${cs}${rs} style="text-align:${aligns[c] ?? "left"}">${xmlEscape(val)}</${tag}>`,
        );
      });
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${xmlEscape(title)}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;margin:24px;color:#1f2328}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{border:1px solid #d0d7de;padding:6px 10px;font-variant-numeric:tabular-nums}
th{background:#f6f8fa;font-weight:600}
</style>
</head>
<body>
<h1>${xmlEscape(title)}</h1>
<table>
${bodyRows}
</table>
</body>
</html>
`;
}

/**
 * Multi-sheet OOXML Excel (.xlsx) binary export via fflate.
 * Preserves literal numbers, booleans, formulas + cached results, bold/italic, and column widths.
 */
export function workbookToXlsx(
  wb: WorkbookData,
  getValue: ValueGetter,
): Uint8Array {
  const files: Zippable = {};

  const sheetOverrides = wb.sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("");

  files["[Content_Types].xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      sheetOverrides +
      `</Types>`,
  );

  files["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
  );

  const wbSheetsXml = wb.sheets
    .map((s, i) => {
      const safeName = s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || `Sheet${i + 1}`;
      return `<sheet name="${xmlEscape(safeName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`;
    })
    .join("");

  files["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${wbSheetsXml}</sheets></workbook>`,
  );

  const wbRelsXml = wb.sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("");

  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      wbRelsXml +
      `<Relationship Id="rId${wb.sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`,
  );

  // Minimal styles: 0=default, 1=bold, 2=italic, 3=bold+italic, 4=currency, 5=percent
  files["xl/styles.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="4">` +
      `<font><sz val="11"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
      `<font><i/><sz val="11"/><name val="Calibri"/></font>` +
      `<font><b/><i/><sz val="11"/><name val="Calibri"/></font>` +
      `</fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="6">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
      `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
      `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
      `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `</cellXfs>` +
      `<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>` +
      `</styleSheet>`,
  );

  wb.sheets.forEach((sheet, idx) => {
    const { maxRow, maxCol } = getSheetUsedBounds(sheet);
    let colsXml = "";
    if (maxCol >= 0) {
      const colParts: string[] = [];
      for (let c = 0; c <= maxCol; c++) {
        const px = getColumnMeta(sheet, c)?.width ?? DEFAULT_COL_WIDTH;
        const chars = Math.max(8, Math.round((px / 7.5) * 10) / 10);
        colParts.push(`<col min="${c + 1}" max="${c + 1}" width="${chars}" customWidth="1"/>`);
      }
      colsXml = `<cols>${colParts.join("")}</cols>`;
    }

    const rowParts: string[] = [];
    for (let r = 0; r <= maxRow; r++) {
      const cellParts: string[] = [];
      for (let c = 0; c <= maxCol; c++) {
        const addr = coordToAddress(r, c);
        const cell = sheet.cells[addr];
        if (!cell) continue;
        const val = getValue(sheet, r, c);
        const fmt = resolveEffectiveFormat(cell.s, getColumnMeta(sheet, c));

        let styleIdx = 0;
        if (cell.s?.bold && cell.s?.italic) styleIdx = 3;
        else if (cell.s?.bold) styleIdx = 1;
        else if (cell.s?.italic) styleIdx = 2;
        else if (fmt?.type === "currency" || fmt?.type === "number") styleIdx = 4;
        else if (fmt?.type === "percent") styleIdx = 5;
        const sAttr = styleIdx > 0 ? ` s="${styleIdx}"` : "";

        if (cell.f) {
          const formulaBody = xmlEscape(cell.f.slice(1));
          const cached =
            typeof val === "number" && Number.isFinite(val)
              ? `<v>${val}</v>`
              : "";
          cellParts.push(`<c r="${addr}"${sAttr}><f>${formulaBody}</f>${cached}</c>`);
        } else if (typeof cell.v === "number" && Number.isFinite(cell.v)) {
          cellParts.push(`<c r="${addr}"${sAttr}><v>${cell.v}</v></c>`);
        } else if (typeof cell.v === "boolean") {
          cellParts.push(`<c r="${addr}" t="b"${sAttr}><v>${cell.v ? 1 : 0}</v></c>`);
        } else if (typeof cell.v === "string") {
          cellParts.push(
            `<c r="${addr}" t="inlineStr"${sAttr}><is><t>${xmlEscape(cell.v)}</t></is></c>`,
          );
        }
      }
      if (cellParts.length > 0) {
        rowParts.push(`<row r="${r + 1}">${cellParts.join("")}</row>`);
      }
    }

    const mergeRefs = sheet.merges ?? [];
    const mergeXml =
      mergeRefs.length > 0
        ? `<mergeCells count="${mergeRefs.length}">${mergeRefs
            .map((ref) => `<mergeCell ref="${xmlEscape(ref)}"/>`)
            .join("")}</mergeCells>`
        : "";

    files[`xl/worksheets/sheet${idx + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        colsXml +
        `<sheetData>${rowParts.join("")}</sheetData>${mergeXml}</worksheet>`,
    );
  });

  return zipSync(files, { level: 6 });
}

/**
 * Multi-sheet OpenDocument Spreadsheet (.ods) binary export via fflate.
 */
export function workbookToOds(
  wb: WorkbookData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
): Uint8Array {
  const mime = "application/vnd.oasis.opendocument.spreadsheet";
  const tablesXml = wb.sheets
    .map((sheet) => {
      const { maxRow, maxCol } = getSheetUsedBounds(sheet);
      const merges = parseSheetMerges(sheet);
      const anchorMap = new Map<string, CellRange>();
      const coveredSet = new Set<string>();
      for (const m of merges) {
        anchorMap.set(`${m.start.row},${m.start.col}`, m);
        for (let mr = m.start.row; mr <= m.end.row; mr++) {
          for (let mc = m.start.col; mc <= m.end.col; mc++) {
            if (mr === m.start.row && mc === m.start.col) continue;
            coveredSet.add(`${mr},${mc}`);
          }
        }
      }
      let outMaxR = Math.max(0, maxRow);
      let outMaxC = Math.max(0, maxCol);
      for (const m of merges) {
        if (m.end.row > outMaxR) outMaxR = m.end.row;
        if (m.end.col > outMaxC) outMaxC = m.end.col;
      }
      const rowsXml: string[] = [];
      for (let r = 0; r <= outMaxR; r++) {
        const cellsXml: string[] = [];
        for (let c = 0; c <= outMaxC; c++) {
          const key = `${r},${c}`;
          if (coveredSet.has(key)) {
            cellsXml.push(`<table:covered-table-cell/>`);
            continue;
          }
          const m = anchorMap.get(key);
          const spanAttr =
            (m && m.end.col > c
              ? ` table:number-columns-spanned="${m.end.col - c + 1}"`
              : "") +
            (m && m.end.row > r
              ? ` table:number-rows-spanned="${m.end.row - r + 1}"`
              : "");
          const cell = sheet.cells[coordToAddress(r, c)];
          const val = getValue(sheet, r, c);
          const fmt = resolveEffectiveFormat(cell?.s, getColumnMeta(sheet, c));
          const display = formatCellValue(val, fmt, formatOptions);

          if (!cell && val === null) {
            cellsXml.push(`<table:table-cell${spanAttr}/>`);
          } else if (typeof val === "number" && Number.isFinite(val)) {
            const fAttr = cell?.f
              ? ` table:formula="of:${xmlEscape(cell.f)}"`
              : "";
            cellsXml.push(
              `<table:table-cell office:value-type="float" office:value="${val}"${fAttr}${spanAttr}><text:p>${xmlEscape(display)}</text:p></table:table-cell>`,
            );
          } else if (typeof val === "boolean") {
            cellsXml.push(
              `<table:table-cell office:value-type="boolean" office:boolean-value="${val ? "true" : "false"}"${spanAttr}><text:p>${xmlEscape(display)}</text:p></table:table-cell>`,
            );
          } else {
            cellsXml.push(
              `<table:table-cell office:value-type="string"${spanAttr}><text:p>${xmlEscape(display)}</text:p></table:table-cell>`,
            );
          }
        }
        rowsXml.push(`<table:table-row>${cellsXml.join("")}</table:table-row>`);
      }
      return `<table:table table:name="${xmlEscape(sheet.name)}">${rowsXml.join("")}</table:table>`;
    })
    .join("");

  const contentXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ` +
    `xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ` +
    `xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">` +
    `<office:body><office:spreadsheet>${tablesXml}</office:spreadsheet></office:body></office:document-content>`;

  const manifestXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">` +
    `<manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/>` +
    `<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>` +
    `</manifest:manifest>`;

  return zipSync({
    mimetype: [strToU8(mime), { level: 0 }],
    "content.xml": strToU8(contentXml),
    "META-INF/manifest.xml": strToU8(manifestXml),
  });
}

/**
 * OpenDocument Text (.odt) document containing a clean formatted table via fflate.
 */
export function sheetToOdt(
  sheet: SheetData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
  title = sheet.name,
): Uint8Array {
  const mime = "application/vnd.oasis.opendocument.text";
  const { rows } = getDisplayMatrix(sheet, getValue, formatOptions);
  const colCount = rows[0]?.length ?? 1;

  const colsXml = `<table:table-column table:number-columns-repeated="${colCount}"/>`;
  const rowsXml = rows
    .map((row) => {
      const cells = row
        .map(
          (val) =>
            `<table:table-cell office:value-type="string"><text:p>${xmlEscape(val)}</text:p></table:table-cell>`,
        )
        .join("");
      return `<table:table-row>${cells}</table:table-row>`;
    })
    .join("");

  const contentXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ` +
    `xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ` +
    `xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">` +
    `<office:body><office:text>` +
    `<text:h text:outline-level="1">${xmlEscape(title)}</text:h>` +
    `<table:table table:name="${xmlEscape(sheet.name)}">${colsXml}${rowsXml}</table:table>` +
    `</office:text></office:body></office:document-content>`;

  const manifestXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">` +
    `<manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/>` +
    `<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>` +
    `</manifest:manifest>`;

  return zipSync({
    mimetype: [strToU8(mime), { level: 0 }],
    "content.xml": strToU8(contentXml),
    "META-INF/manifest.xml": strToU8(manifestXml),
  });
}

/**
 * Pure-TS paginated vector PDF 1.4 table generator (Desktop + Mobile safe, zero native deps).
 * Uses standard Type1 Helvetica/Helvetica-Bold fonts with WinAnsi sanitization.
 */
export function sheetToPdf(
  sheet: SheetData,
  getValue: ValueGetter,
  formatOptions?: FormatOptions,
  title = sheet.name,
): Uint8Array {
  const { rows, aligns } = getDisplayMatrix(sheet, getValue, formatOptions);
  const colCount = Math.max(1, aligns.length);
  const landscape = colCount > 5;
  const pageW = landscape ? 842 : 595;
  const pageH = landscape ? 595 : 842;
  const margin = 36;
  const usableW = pageW - margin * 2;
  const rowH = 20;
  const fontSize = 9;
  const headerTop = pageH - margin - 24;

  // Compute proportional column widths from actual sheet widths
  const rawWidths: number[] = [];
  let sumW = 0;
  for (let c = 0; c < colCount; c++) {
    const w = getColumnMeta(sheet, c)?.width ?? DEFAULT_COL_WIDTH;
    rawWidths.push(w);
    sumW += w;
  }
  const colWidths = rawWidths.map((w) => (w / (sumW || 1)) * usableW);

  const pdfEscape = (s: string): string => {
    // Map to safe WinAnsi/ASCII printable range for Type1 Helvetica
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      const ch = code >= 32 && code <= 255 ? s[i]! : "?";
      if (ch === "\\" || ch === "(" || ch === ")") out += `\\${ch}`;
      else out += ch;
    }
    return out;
  };

  const rowsPerPage = Math.max(1, Math.floor((headerTop - margin - 24) / rowH));
  const dataRows = rows.length > 0 ? rows : [[""]];
  const totalPages = Math.max(1, Math.ceil(dataRows.length / rowsPerPage));
  const pageStreams: string[] = [];

  for (let p = 0; p < totalPages; p++) {
    const slice = dataRows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    const cmds: string[] = [];

    // Title
    cmds.push(`BT /F2 13 Tf ${margin} ${pageH - margin - 10} Td (${pdfEscape(title)}) Tj ET`);

    let y = headerTop;
    slice.forEach((row, idx) => {
      const isFirstHeader = p === 0 && idx === 0 && dataRows.length > 1;
      const cellBottom = y - rowH;

      if (isFirstHeader) {
        cmds.push(`0.94 0.95 0.96 rg ${margin} ${cellBottom} ${usableW} ${rowH} re f`);
      }

      cmds.push(`0.82 0.84 0.87 RG 0.5 w ${margin} ${cellBottom} ${usableW} ${rowH} re S`);

      let x = margin;
      for (let c = 0; c < colCount; c++) {
        const cw = colWidths[c]!;
        if (c > 0) {
          cmds.push(`${x.toFixed(2)} ${cellBottom.toFixed(2)} m ${x.toFixed(2)} ${y.toFixed(2)} l S`);
        }
        const rawText = (row[c] ?? "").replace(/\r?\n/g, " ");
        const maxChars = Math.max(2, Math.floor((cw - 8) / (fontSize * 0.54)));
        const clipped =
          rawText.length > maxChars
            ? rawText.slice(0, Math.max(1, maxChars - 1)) + "."
            : rawText;

        const textW = clipped.length * fontSize * 0.52;
        let tx = x + 4;
        if (aligns[c] === "right") tx = Math.max(x + 4, x + cw - textW - 4);
        else if (aligns[c] === "center") tx = Math.max(x + 4, x + (cw - textW) / 2);

        const fontRef = isFirstHeader ? "/F2" : "/F1";
        cmds.push(
          `0.12 0.14 0.16 rg BT ${fontRef} ${fontSize} Tf ${tx.toFixed(2)} ${(cellBottom + 6).toFixed(2)} Td (${pdfEscape(clipped)}) Tj ET`,
        );
        x += cw;
      }

      y -= rowH;
    });

    // Page footer
    cmds.push(
      `0.45 0.48 0.52 rg BT /F1 8 Tf ${margin} ${margin - 14} Td (Page ${p + 1} / ${totalPages}) Tj ET`,
    );
    pageStreams.push(cmds.join("\n"));
  }

  // Assemble PDF 1.4 objects
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(""); // 1
  const pagesId = addObj(""); // 2
  const fontRegularId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"); // 3
  const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"); // 4

  const pageIds: number[] = [];
  for (const stream of pageStreams) {
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
        `/Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> ` +
        `/Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  // Encode as Latin-1 bytes so 1 char === 1 byte matching xref offsets
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }
  return bytes;
}
