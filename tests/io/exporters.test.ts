import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { FormulaEngine } from "../../src/formula/graph";
import {
  sheetToHtml,
  sheetToJson,
  sheetToOdt,
  sheetToPdf,
  sheetToPlainText,
  sheetToTsv,
  workbookToOds,
  workbookToXlsx,
} from "../../src/io/exporters";
import { createExpenseTrackerWorkbook } from "../../src/model/templates";

describe("multi-format exporters", () => {
  const wb = createExpenseTrackerWorkbook("USD", 2);
  const engine = new FormulaEngine();
  engine.rebuild(wb);
  const sheet = wb.sheets[0]!;
  const getVal = (s: typeof sheet, r: number, c: number) => engine.getValue(s, r, c);

  it("exports valid JSON, TSV, aligned plain text, and HTML", () => {
    const jsonText = sheetToJson(sheet, getVal, { locale: "en-US" });
    const parsed = JSON.parse(jsonText) as Array<Record<string, unknown>>;
    expect(parsed.length).toBeGreaterThanOrEqual(4);
    expect(parsed[0]?.Category).toBe("Housing");
    expect(parsed[0]?.Amount).toBe(1200);

    const tsv = sheetToTsv(sheet, getVal, { locale: "en-US" });
    expect(tsv).toContain("Category\tDescription\tAmount");

    const txt = sheetToPlainText(sheet, getVal, { locale: "en-US" });
    expect(txt).toContain("--+--");
    expect(txt).toContain("Monthly rent");

    const html = sheetToHtml(sheet, getVal, { locale: "en-US" }, "Expenses");
    expect(html).toContain("<table>");
    expect(html).toContain("Monthly rent");
  });

  it("generates valid multi-sheet XLSX, ODS, and ODT ZIP archives", () => {
    const xlsx = workbookToXlsx(wb, getVal);
    const xlsxFiles = unzipSync(xlsx);
    expect(xlsxFiles["[Content_Types].xml"]).toBeDefined();
    expect(xlsxFiles["xl/workbook.xml"]).toBeDefined();
    expect(xlsxFiles["xl/worksheets/sheet1.xml"]).toBeDefined();
    expect(xlsxFiles["xl/worksheets/sheet2.xml"]).toBeDefined();
    const sheet2Xml = strFromU8(xlsxFiles["xl/worksheets/sheet2.xml"]!);
    expect(sheet2Xml).toContain("<f>SUM(B2:B6)</f>");

    const ods = workbookToOds(wb, getVal, { locale: "en-US" });
    const odsFiles = unzipSync(ods);
    expect(strFromU8(odsFiles["mimetype"]!)).toBe(
      "application/vnd.oasis.opendocument.spreadsheet",
    );
    expect(strFromU8(odsFiles["content.xml"]!)).toContain('table:name="Summary"');

    const odt = sheetToOdt(sheet, getVal, { locale: "en-US" }, "Expenses");
    const odtFiles = unzipSync(odt);
    expect(strFromU8(odtFiles["mimetype"]!)).toBe(
      "application/vnd.oasis.opendocument.text",
    );
    expect(strFromU8(odtFiles["content.xml"]!)).toContain("<table:table");
  });

  it("generates a valid PDF 1.4 binary document", () => {
    const pdfBytes = sheetToPdf(sheet, getVal, { locale: "en-US" }, "Expenses");
    const text = new TextDecoder("latin1").decode(pdfBytes);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("Monthly rent");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
  });
});
