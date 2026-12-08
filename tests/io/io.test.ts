import { describe, expect, it } from "vitest";
import { FormulaEngine } from "../../src/formula/graph";
import { csvToSheet, parseCsv, serializeCsv, sheetToCsv } from "../../src/io/csv";
import { markdownToSheet, sheetToMarkdown } from "../../src/io/markdown";
import { parseTsv, serializeTsv } from "../../src/io/tsv";
import { createEmptyWorkbook, getCell, setCell, setColumnMeta } from "../../src/model/document";

describe("CSV import and export", () => {
  it("handles RFC 4180 quotes, commas, embedded newlines, and semicolon locales", () => {
    const input = 'Item,Notes,Amount\n"Coffee, large","Line 1\nLine 2",$4.50\n"He said ""hi""",Plain,12\n';
    const rows = parseCsv(input);
    expect(rows).toEqual([
      ["Item", "Notes", "Amount"],
      ["Coffee, large", "Line 1\nLine 2", "$4.50"],
      ['He said "hi"', "Plain", "12"],
    ]);
    expect(parseCsv(serializeCsv(rows))).toEqual(rows);

    const semi = "Item;Amount\nRent;1200\n";
    expect(parseCsv(semi)).toEqual([
      ["Item", "Amount"],
      ["Rent", "1200"],
    ]);
  });

  it("imports CSV into a typed sheet and exports evaluated formulas", () => {
    const sheet = csvToSheet("Item,Amount\nGroceries,$45.50\nCoffee,$4.50\n", "Expenses", {
      boldHeader: true,
    });
    expect(getCell(sheet, 0, 0)?.s?.bold).toBe(true);
    expect(getCell(sheet, 1, 1)?.v).toBe(45.5);

    setCell(sheet, 3, 0, { v: "Total" });
    setCell(sheet, 3, 1, { f: "=SUM(B2:B3)" });
    const wb = createEmptyWorkbook();
    wb.sheets[0] = sheet;
    const engine = new FormulaEngine();
    engine.rebuild(wb);

    const csv = sheetToCsv(sheet, (r, c) => engine.getValue(sheet, r, c), {
      locale: "en-US",
    });
    expect(csv).toContain("Total,50");
  });
});

describe("TSV clipboard interop", () => {
  it("round-trips tabular cells including quoted multiline values", () => {
    const rows = [
      ["A", "B\nC"],
      ['Quote "x"', "42"],
    ];
    expect(parseTsv(serializeTsv(rows))).toEqual(rows);
  });
});

describe("Markdown table export and import", () => {
  it("exports evaluated table with alignments, escaped pipes, and optional formula notes", () => {
    const wb = createEmptyWorkbook();
    const sheet = wb.sheets[0]!;
    setColumnMeta(sheet, 1, {
      align: "right",
      format: { type: "currency", currency: "USD", decimals: 2 },
    });
    setCell(sheet, 0, 0, { v: "Item | Category", s: { bold: true } });
    setCell(sheet, 0, 1, { v: "Amount", s: { bold: true } });
    setCell(sheet, 1, 0, { v: "Rent" });
    setCell(sheet, 1, 1, { v: 1200 });
    setCell(sheet, 2, 0, { v: "Total" });
    setCell(sheet, 2, 1, { f: "=SUM(B2:B2)" });

    const engine = new FormulaEngine();
    engine.rebuild(wb);

    const md = sheetToMarkdown(
      sheet,
      (r, c) => engine.getValue(sheet, r, c),
      { locale: "en-US" },
      { includeFormulaNotes: true },
    );
    expect(md).toContain("| Item \\| Category | Amount |");
    expect(md).toContain("| :--- | ---: |");
    expect(md).toContain("| Total | $1,200.00 |");
    expect(md).toContain("`B3`: `=SUM(B2:B2)`");

    const imported = markdownToSheet(md, "Imported");
    expect(imported).not.toBeNull();
    expect(getCell(imported!, 0, 0)?.v).toBe("Item | Category");
    expect(getCell(imported!, 1, 1)?.v).toBe(1200);
    expect(imported!.columns?.["1"]?.align).toBe("right");
  });
});
