import { describe, expect, it } from "vitest";
import { FormulaEngine } from "../../src/formula/graph";
import {
  extractFormulaReferences,
  rewriteFormulaForStructuralChange,
  shiftFormulaReferences,
} from "../../src/formula/refs";
import {
  createEmptySheet,
  createEmptyWorkbook,
  setCell,
} from "../../src/model/document";
import { isCellError } from "../../src/model/types";

describe("formula engine evaluation", () => {
  it("evaluates arithmetic, operator precedence, percentages, and comparisons", () => {
    const wb = createEmptyWorkbook();
    const sheet = wb.sheets[0]!;
    setCell(sheet, 0, 0, { v: 10 });
    setCell(sheet, 0, 1, { v: 5 });
    setCell(sheet, 0, 2, { f: "=A1+B1*2" });
    setCell(sheet, 0, 3, { f: "=(A1+B1)*2" });
    setCell(sheet, 0, 4, { f: "=2^3^2" });
    setCell(sheet, 0, 5, { f: "=200*15%" });
    setCell(sheet, 0, 6, { f: "=A1/0" });
    setCell(sheet, 0, 7, { f: '=IF(B1>3, "High", "Low")' });

    const engine = new FormulaEngine();
    engine.rebuild(wb);

    expect(engine.getValue(sheet, 0, 2)).toBe(20);
    expect(engine.getValue(sheet, 0, 3)).toBe(30);
    expect(engine.getValue(sheet, 0, 4)).toBe(512);
    expect(engine.getValue(sheet, 0, 5)).toBe(30);
    const div0 = engine.getValue(sheet, 0, 6);
    expect(isCellError(div0) && div0.code).toBe("#DIV/0!");
    expect(engine.getValue(sheet, 0, 7)).toBe("High");
  });

  it("evaluates expense workflows: SUM, SUMIF, SUMIFS, AVERAGE, COUNTIF, open ranges, cross-sheet refs", () => {
    const wb = createEmptyWorkbook({ sheetName: "Expenses" });
    const expenses = wb.sheets[0]!;
    const summary = createEmptySheet("Summary");
    wb.sheets.push(summary);

    const rows: Array<[string, string, number]> = [
      ["2026-12-01", "Food", 45.5],
      ["2026-12-02", "Rent", 1200],
      ["2026-12-03", "Food", 32.0],
      ["2026-12-05", "Transport", 18.5],
    ];
    setCell(expenses, 0, 0, { v: "Date" });
    setCell(expenses, 0, 1, { v: "Category" });
    setCell(expenses, 0, 2, { v: "Amount" });
    rows.forEach(([date, cat, amt], idx) => {
      setCell(expenses, idx + 1, 0, { v: date });
      setCell(expenses, idx + 1, 1, { v: cat });
      setCell(expenses, idx + 1, 2, { v: amt });
    });

    setCell(summary, 0, 0, { f: "=SUM(Expenses!C2:C)" });
    setCell(summary, 1, 0, { f: '=SUMIF(Expenses!B2:B5, "Food", Expenses!C2:C5)' });
    setCell(summary, 2, 0, { f: '=COUNTIF(Expenses!C2:C5, ">40")' });
    setCell(summary, 3, 0, { f: "=AVERAGE(Expenses!C2:C5)" });
    setCell(summary, 4, 0, { f: '=SUMIFS(Expenses!C2:C5, Expenses!B2:B5, "Food", Expenses!C2:C5, ">40")' });

    const engine = new FormulaEngine();
    engine.rebuild(wb);

    expect(engine.getValue(summary, 0, 0)).toBeCloseTo(1296, 6);
    expect(engine.getValue(summary, 1, 0)).toBeCloseTo(77.5, 6);
    expect(engine.getValue(summary, 2, 0)).toBe(2);
    expect(engine.getValue(summary, 3, 0)).toBeCloseTo(324, 6);
    expect(engine.getValue(summary, 4, 0)).toBeCloseTo(45.5, 6);

    // Incremental update propagates across sheets through range subscriptions
    setCell(expenses, 3, 2, { v: 132.0 });
    engine.invalidateCells(wb, [{ sheetId: expenses.id, row: 3, col: 2 }]);
    expect(engine.getValue(summary, 0, 0)).toBeCloseTo(1396, 6);
    expect(engine.getValue(summary, 1, 0)).toBeCloseTo(177.5, 6);
    expect(engine.getValue(summary, 4, 0)).toBeCloseTo(177.5, 6);
  });

  it("short-circuits IF/IFERROR and detects circular references cleanly", () => {
    const wb = createEmptyWorkbook();
    const sheet = wb.sheets[0]!;
    setCell(sheet, 0, 0, { v: 0 });
    setCell(sheet, 0, 1, { f: "=IF(A1=0, 0, 100/A1)" });
    setCell(sheet, 0, 2, { f: '=IFERROR(100/A1, "N/A")' });
    // Cycle: B2 -> C2 -> B2
    setCell(sheet, 1, 1, { f: "=C2+1" });
    setCell(sheet, 1, 2, { f: "=B2+1" });

    const engine = new FormulaEngine();
    engine.rebuild(wb);

    expect(engine.getValue(sheet, 0, 1)).toBe(0);
    expect(engine.getValue(sheet, 0, 2)).toBe("N/A");
    const cyc1 = engine.getValue(sheet, 1, 1);
    const cyc2 = engine.getValue(sheet, 1, 2);
    expect(isCellError(cyc1) && cyc1.code).toBe("#CYCLE!");
    expect(isCellError(cyc2) && cyc2.code).toBe("#CYCLE!");
  });

  it("supports lookup, text, and date functions", () => {
    const wb = createEmptyWorkbook();
    const s = wb.sheets[0]!;
    setCell(s, 0, 0, { v: "Apples" });
    setCell(s, 0, 1, { v: 3.5 });
    setCell(s, 1, 0, { v: "Bread" });
    setCell(s, 1, 1, { v: 4.25 });

    setCell(s, 3, 0, { f: '=VLOOKUP("Bread", A1:B2, 2, FALSE)' });
    setCell(s, 3, 1, { f: '=XLOOKUP("Apples", A1:A2, B1:B2, 0)' });
    setCell(s, 3, 2, { f: '=TEXTJOIN(", ", TRUE, A1:A2)' });
    setCell(s, 3, 3, { f: '=DAYS("2026-12-31", "2026-12-01")' });
    setCell(s, 3, 4, { f: '=INDEX(B1:B2, MATCH("Bread", A1:A2, 0))' });

    const engine = new FormulaEngine();
    engine.rebuild(wb);

    expect(engine.getValue(s, 3, 0)).toBe(4.25);
    expect(engine.getValue(s, 3, 1)).toBe(3.5);
    expect(engine.getValue(s, 3, 2)).toBe("Apples, Bread");
    expect(engine.getValue(s, 3, 3)).toBe(30);
    expect(engine.getValue(s, 3, 4)).toBe(4.25);
  });

  it("evaluates FX currency conversion with injected rates and safe fallbacks", () => {
    const wb = createEmptyWorkbook();
    const s = wb.sheets[0]!;
    setCell(s, 0, 0, { v: 100 });
    setCell(s, 0, 1, { f: '=FX("USD", "BRL")' });
    setCell(s, 0, 2, { f: '=FX("usd", "brl", A1)' });
    setCell(s, 0, 3, { f: '=FX("EUR", "EUR", 42)' });
    setCell(s, 0, 4, { f: '=FX("USD", "ZZZ")' });

    const table: Record<string, number> = { USD: 1, BRL: 5.5, EUR: 0.9 };
    const engine = new FormulaEngine((from, to) => {
      const f = table[from];
      const t = table[to];
      return f && t ? t / f : null;
    });
    engine.rebuild(wb);

    expect(engine.getValue(s, 0, 1)).toBeCloseTo(5.5, 6);
    expect(engine.getValue(s, 0, 2)).toBeCloseTo(550, 6);
    expect(engine.getValue(s, 0, 3)).toBe(42);
    const missing = engine.getValue(s, 0, 4);
    expect(isCellError(missing) && missing.code).toBe("#N/A");
  });

  it("shifts and rewrites formula references cleanly", () => {
    expect(shiftFormulaReferences("=SUM($A$1:A5)+B$2", 2, 1)).toBe(
      "=SUM($A$1:B7)+C$2",
    );
    expect(shiftFormulaReferences("=A1+5", -1, 0)).toBe("=#REF!+5");

    expect(
      rewriteFormulaForStructuralChange("=SUM(C2:C10)+C12", "Expenses", {
        kind: "insert-rows",
        sheetName: "Expenses",
        atRow: 4,
        count: 2,
      }),
    ).toBe("=SUM(C2:C12)+C14");

    expect(
      rewriteFormulaForStructuralChange("=SUM(Expenses!C2:C10)", "Summary", {
        kind: "rename-sheet",
        oldName: "Expenses",
        newName: "Monthly Budget",
      }),
    ).toBe("=SUM('Monthly Budget'!C2:C10)");
  });

  it("extracts formula references cleanly even while mid-edit", () => {
    const refs = extractFormulaReferences("=SUM(B2:B6) + C4 + Sheet2!A1 + B2:B6", {
      maxRow: 10,
      maxCol: 5,
    });
    expect(refs).toHaveLength(3);
    expect(refs[0]).toEqual({
      sheet: undefined,
      range: { start: { row: 1, col: 1 }, end: { row: 5, col: 1 } },
      colorIndex: 0,
    });
    expect(refs[1]?.range).toEqual({
      start: { row: 3, col: 2 },
      end: { row: 3, col: 2 },
    });
    expect(refs[2]?.sheet).toBe("Sheet2");

    // Incomplete formula still highlights typed references
    const partial = extractFormulaReferences("=SUM(D2:D5 + E2");
    expect(partial).toHaveLength(2);
  });

  it("meets performance budget on a 10,000-row expense table", () => {
    const wb = createEmptyWorkbook({ rowCount: 10_005, colCount: 4 });
    const sheet = wb.sheets[0]!;
    setCell(sheet, 0, 0, { v: "Item" });
    setCell(sheet, 0, 1, { v: "Qty" });
    setCell(sheet, 0, 2, { v: "Unit" });
    setCell(sheet, 0, 3, { v: "Total" });

    for (let r = 1; r <= 10_000; r++) {
      setCell(sheet, r, 1, { v: (r % 5) + 1 });
      setCell(sheet, r, 2, { v: 10 });
      setCell(sheet, r, 3, { f: `=B${r + 1}*C${r + 1}` });
    }
    setCell(sheet, 10_001, 3, { f: "=SUM(D2:D10001)" });

    const engine = new FormulaEngine();
    const t0 = performance.now();
    engine.rebuild(wb);
    const rebuildMs = performance.now() - t0;

    expect(engine.getValue(sheet, 10_001, 3)).toBe(300_000);
    expect(rebuildMs).toBeLessThan(1000);

    // Single cell edit should incrementally update only 2 formulas in < 50ms
    setCell(sheet, 5000, 2, { v: 20 });
    const t1 = performance.now();
    const affected = engine.invalidateCells(wb, [
      { sheetId: sheet.id, row: 5000, col: 2 },
    ]);
    const editMs = performance.now() - t1;

    expect(affected.length).toBe(3);
    expect(engine.getValue(sheet, 10_001, 3)).toBe(300_010);
    expect(editMs).toBeLessThan(50);
  });
});
