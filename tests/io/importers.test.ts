import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { FormulaEngine } from "../../src/formula/graph";
import {
  sheetToHtml,
  sheetToJson,
  sheetToTsv,
  workbookToOds,
  workbookToXlsx,
} from "../../src/io/exporters";
import { WorkbookStore } from "../../src/state/store";
import {
  detectImportFormat,
  importSpreadsheetFile,
} from "../../src/io/importers";
import {
  createEmptySheet,
  createEmptyWorkbook,
  getCell,
  setCell,
} from "../../src/model/document";
import type { SheetData, WorkbookData } from "../../src/model/types";

function makeSampleWorkbook(): WorkbookData {
  const wb = createEmptyWorkbook({ sheetName: "Expenses", rowCount: 6, colCount: 3 });
  const s1 = wb.sheets[0]!;
  setCell(s1, 0, 0, { v: "Item", s: { bold: true } });
  setCell(s1, 0, 1, { v: "Amount", s: { bold: true } });
  setCell(s1, 1, 0, { v: "Rent" });
  setCell(s1, 1, 1, { v: 1200 });
  setCell(s1, 2, 0, { v: "Food" });
  setCell(s1, 2, 1, { v: 350.5 });
  setCell(s1, 3, 0, { v: "Total", s: { bold: true } });
  setCell(s1, 3, 1, { f: "=SUM(B2:B3)", s: { bold: true } });
  s1.merges = ["A5:B5"];
  setCell(s1, 4, 0, { v: "Merged note" });

  const s2 = createEmptySheet("Summary", { rowCount: 4, colCount: 2 });
  setCell(s2, 0, 0, { v: "Metric" });
  setCell(s2, 0, 1, { v: "Value" });
  setCell(s2, 1, 0, { v: "Total" });
  setCell(s2, 1, 1, { v: 1550.5 });
  wb.sheets.push(s2);
  return wb;
}

describe("multi-format experimental spreadsheet importer", () => {
  it("detects supported spreadsheet formats by extension", () => {
    expect(detectImportFormat("budget.xlsx")).toBe("xlsx");
    expect(detectImportFormat("data.ODS")).toBe("ods");
    expect(detectImportFormat("notes.md")).toBe("md");
    expect(detectImportFormat("export.html")).toBe("html");
    expect(detectImportFormat("items.csv")).toBe("csv");
    expect(detectImportFormat("items.tsv")).toBe("tsv");
    expect(detectImportFormat("items.json")).toBe("json");
    expect(detectImportFormat("backup.sheet")).toBe("sheet");
  });

  it("round-trips multi-sheet .xlsx preserving tabs, formulas, styles, and cached values", () => {
    const wb = makeSampleWorkbook();
    const engine = new FormulaEngine();
    engine.rebuild(wb);
    const getVal = (s: SheetData, r: number, c: number) => engine.getValue(s, r, c);

    const xlsxBytes = workbookToXlsx(wb, getVal);

    const withFormulas = importSpreadsheetFile("Budget.xlsx", xlsxBytes, {
      importFormulas: true,
    });
    expect(withFormulas.format).toBe("xlsx");
    expect(withFormulas.sheets).toHaveLength(2);
    expect(withFormulas.sheets[0]?.name).toBe("Expenses");
    expect(withFormulas.sheets[1]?.name).toBe("Summary");
    expect(getCell(withFormulas.sheets[0]!, 1, 0)?.v).toBe("Rent");
    expect(getCell(withFormulas.sheets[0]!, 1, 1)?.v).toBe(1200);
    expect(getCell(withFormulas.sheets[0]!, 3, 1)?.f).toBe("=SUM(B2:B3)");
    expect(getCell(withFormulas.sheets[0]!, 0, 0)?.s?.bold).toBe(true);
    expect(withFormulas.sheets[0]?.merges).toEqual(["A5:B5"]);

    // Import cached values only + pick second sheet only
    const valuesOnly = importSpreadsheetFile("Budget.xlsx", xlsxBytes, {
      importFormulas: false,
      selectedIndices: [0],
    });
    expect(valuesOnly.sheets).toHaveLength(1);
    expect(getCell(valuesOnly.sheets[0]!, 3, 1)?.f).toBeUndefined();
    expect(getCell(valuesOnly.sheets[0]!, 3, 1)?.v).toBe(1550.5);
  });

  it("reads Excel sharedStrings and serial dates in .xlsx files", () => {
    const zip = zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Bank" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/sharedStrings.xml": strToU8(
        `<sst><si><t>Date</t></si><si><t>Coffee</t></si></sst>`,
      ),
      "xl/styles.xml": strToU8(
        `<styleSheet><fonts><font/></fonts><cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="14" fontId="0"/></cellXfs></styleSheet>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" s="1"><v>46023</v></c><c r="B2" t="s"><v>1</v></c></row></sheetData></worksheet>`,
      ),
    });

    const res = importSpreadsheetFile("bank.xlsx", zip);
    expect(res.sheets).toHaveLength(1);
    expect(getCell(res.sheets[0]!, 0, 0)?.v).toBe("Date");
    expect(getCell(res.sheets[0]!, 1, 0)?.v).toBe("2026-01-01");
    expect(getCell(res.sheets[0]!, 1, 1)?.v).toBe("Coffee");
  });

  it("round-trips .ods archives via fflate", () => {
    const wb = makeSampleWorkbook();
    const engine = new FormulaEngine();
    engine.rebuild(wb);
    const getVal = (s: SheetData, r: number, c: number) => engine.getValue(s, r, c);

    const odsBytes = workbookToOds(wb, getVal);
    const odsRes = importSpreadsheetFile("Budget.ods", odsBytes);
    expect(odsRes.sheets).toHaveLength(2);
    expect(odsRes.sheets[0]?.name).toBe("Expenses");
    expect(getCell(odsRes.sheets[0]!, 1, 1)?.v).toBe(1200);
    expect(getCell(odsRes.sheets[1]!, 1, 1)?.v).toBe(1550.5);
    expect(odsRes.sheets[0]?.merges).toEqual(["A5:B5"]);
  });

  it("appends imported sheets with unique IDs/names, dirty state, and undo support", () => {
    const wb = createEmptyWorkbook({ sheetName: "Expenses", rowCount: 4, colCount: 3 });
    const store = new WorkbookStore(wb);
    const existingId = store.getActiveSheet().id;

    // Simulate importing a sheet that collides on both id and name
    const incoming = createEmptySheet("Expenses", { id: existingId, rowCount: 4, colCount: 3 });
    setCell(incoming, 0, 0, { v: "Imported" });

    const added = store.appendSheets([incoming]);
    expect(added).toHaveLength(1);
    expect(added[0]!.id).not.toBe(existingId);
    expect(added[0]!.name).toBe("Expenses 2");
    expect(store.getActiveSheet().id).toBe(added[0]!.id);
    expect(store.isDirty()).toBe(true);
    expect(store.getWorkbook().sheets).toHaveLength(2);

    expect(store.undo()).toBe(true);
    expect(store.getWorkbook().sheets).toHaveLength(1);
    expect(store.getActiveSheet().id).toBe(existingId);
  });

  it("parses CSV (semicolon auto-detect), TSV, HTML, JSON, and multi-table Markdown", () => {
    const semiCsv = strToU8("Item;Price\nCoffee;12,50\nTea;8,00\n");
    const csvRes = importSpreadsheetFile("prices.csv", semiCsv, {
      freezeFirstRow: true,
    });
    expect(csvRes.sheets[0]?.frozenRows).toBe(1);
    expect(getCell(csvRes.sheets[0]!, 1, 1)?.v).toBe(12.5);

    const wb = makeSampleWorkbook();
    const engine = new FormulaEngine();
    engine.rebuild(wb);
    const getVal = (s: SheetData, r: number, c: number) => engine.getValue(s, r, c);

    const tsvRes = importSpreadsheetFile(
      "data.tsv",
      strToU8(sheetToTsv(wb.sheets[0]!, getVal, { locale: "en-US" })),
      { decimalSep: "." },
    );
    expect(getCell(tsvRes.sheets[0]!, 1, 0)?.v).toBe("Rent");

    const htmlRes = importSpreadsheetFile(
      "page.html",
      strToU8(sheetToHtml(wb.sheets[0]!, getVal, { locale: "en-US" })),
      { decimalSep: "." },
    );
    expect(getCell(htmlRes.sheets[0]!, 0, 0)?.s?.bold).toBe(true);
    expect(getCell(htmlRes.sheets[0]!, 1, 1)?.v).toBe(1200);

    // Also verify decimal-comma HTML round-trip (e.g. pt-BR "1.200")
    const brHtmlRes = importSpreadsheetFile(
      "pagina.html",
      strToU8(sheetToHtml(wb.sheets[0]!, getVal, { locale: "pt-BR" })),
      { decimalSep: "," },
    );
    expect(getCell(brHtmlRes.sheets[0]!, 1, 1)?.v).toBe(1200);

    const jsonRes = importSpreadsheetFile("rows.json", strToU8(sheetToJson(wb.sheets[0]!, getVal)));
    expect(getCell(jsonRes.sheets[0]!, 0, 0)?.v).toBe("Item");
    expect(getCell(jsonRes.sheets[0]!, 1, 1)?.v).toBe(1200);

    const mdDoc = strToU8(
      "# Notes\n\n| A | B |\n|---|---|\n| One | 1 |\n\nSome prose.\n\n| X | Y |\n|---|---|\n| Two | 2 |\n",
    );
    const mdRes = importSpreadsheetFile("notes.md", mdDoc);
    expect(mdRes.sheets).toHaveLength(2);
    expect(getCell(mdRes.sheets[0]!, 1, 0)?.v).toBe("One");
    expect(getCell(mdRes.sheets[1]!, 1, 1)?.v).toBe(2);
  });

  it("handles self-closing empty XLSX cells and xf styles without swallowing column A", () => {
    const xlsxBytes = zipSync({
      "xl/workbook.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
          `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets><sheet name="Página1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
          `</Relationships>`,
      ),
      "xl/sharedStrings.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>` +
          `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
          `<si><t>Despesa</t></si><si><t>Vencimento</t></si><si><t>Valor</t></si>` +
          `<si><t>Status</t></si><si><t>Amil Dental</t></si><si><t>Pago</t></si>` +
          `<si><t>MEGA</t></si></sst>`,
      ),
      "xl/styles.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>` +
          `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
          `<numFmts count="2">` +
          `<numFmt numFmtId="164" formatCode="[$R$ -416]#,##0.00"/>` +
          `<numFmt numFmtId="165" formatCode="DD/MM/YYYY"/>` +
          `</numFmts>` +
          `<fonts count="2"><font><sz val="11"/></font><font><b/><sz val="11"/></font></fonts>` +
          `<cellXfs count="4">` +
          `<xf numFmtId="0" fontId="0"/>` +
          `<xf numFmtId="0" fontId="1"><alignment horizontal="left"/></xf>` +
          `<xf numFmtId="164" fontId="0"/>` +
          `<xf numFmtId="165" fontId="0"><alignment horizontal="right"/></xf>` +
          `</cellXfs></styleSheet>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>` +
          `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
          `<row r="1">` +
          `<c r="A1" s="1" t="s"><v>0</v></c>` +
          `<c r="B1" s="1" t="s"><v>1</v></c>` +
          `<c r="C1" s="1" t="s"><v>2</v></c>` +
          `<c r="D1" s="1" t="s"><v>3</v></c>` +
          `<c r="E1" s="0"/>` +
          `</row>` +
          `<row r="2">` +
          `<c r="A2" s="0" t="s"><v>4</v></c>` +
          `<c r="B2" s="3"><v>46397</v></c>` +
          `<c r="C2" s="2"><v>26.99</v></c>` +
          `<c r="D2" s="0" t="s"><v>5</v></c>` +
          `<c r="E2" s="0"/>` +
          `</row>` +
          `<row r="3">` +
          `<c r="A3" s="0" t="s"><v>6</v></c>` +
          `<c r="C3" s="2"><v>60.99</v></c>` +
          `</row>` +
          `</sheetData></worksheet>`,
      ),
    });

    const res = importSpreadsheetFile("Despesas.xlsx", xlsxBytes);
    expect(res.sheets).toHaveLength(1);
    const sheet = res.sheets[0]!;
    expect(getCell(sheet, 0, 0)?.v).toBe("Despesa");
    expect(getCell(sheet, 1, 0)?.v).toBe("Amil Dental");
    expect(getCell(sheet, 2, 0)?.v).toBe("MEGA");
    expect(getCell(sheet, 0, 4)).toBeUndefined();
    expect(getCell(sheet, 1, 4)).toBeUndefined();
    expect(getCell(sheet, 1, 1)?.v).toBe("2027-01-10");
    expect(getCell(sheet, 1, 1)?.s?.format?.type).toBe("date");
    expect(getCell(sheet, 1, 2)?.v).toBe(26.99);
    expect(getCell(sheet, 1, 2)?.s?.format).toEqual({
      type: "currency",
      currency: "BRL",
      decimals: 2,
    });
  });
});
