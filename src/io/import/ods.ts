import { strFromU8, unzipSync } from "fflate";
import { MAX_COLS, MAX_ROWS } from "../../model/address";
import { createEmptySheet, setCell } from "../../model/document";
import { serializeSheetMerges } from "../../model/merges";
import type { CellRange, CellStyle, SheetData } from "../../model/types";
import type { ImportOptions } from "./types";
import { decodeXmlEntities, readAttr } from "./xml";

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

export function parseOds(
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
