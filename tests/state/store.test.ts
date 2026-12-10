import { describe, expect, it } from "vitest";
import { createEmptyWorkbook } from "../../src/model/document";
import { WorkbookStore } from "../../src/state/store";

describe("WorkbookStore and undo/redo history", () => {
  it("edits cells, recalculates formulas, and undoes/redoes cleanly", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ frozenRows: 1 }));
    expect(store.isDirty()).toBe(false);

    store.setCellRaw(1, 0, "Groceries");
    store.setCellRaw(1, 1, "$45.50");
    store.setCellRaw(2, 0, "Coffee");
    store.setCellRaw(2, 1, "$4.50");
    store.setCellRaw(3, 1, "=SUM(B2:B3)");

    expect(store.isDirty()).toBe(true);
    expect(store.getEvaluatedValue(3, 1)).toBe(50);

    store.setCellRaw(2, 1, "$14.50");
    expect(store.getEvaluatedValue(3, 1)).toBe(60);

    expect(store.undo()).toBe(true);
    expect(store.getEvaluatedValue(3, 1)).toBe(50);

    expect(store.redo()).toBe(true);
    expect(store.getEvaluatedValue(3, 1)).toBe(60);
  });

  it("rewrites formulas on row/col insertion, deletion, and sheet rename with undo", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ sheetName: "Expenses" }));
    store.setCellRaw(0, 0, "Amount");
    store.setCellRaw(1, 0, "10");
    store.setCellRaw(2, 0, "20");
    store.setCellRaw(3, 0, "=SUM(A2:A3)");
    expect(store.getEvaluatedValue(3, 0)).toBe(30);

    // Insert row above row index 2
    store.insertRows(2, 1);
    expect(store.getRawInputText(4, 0)).toBe("=SUM(A2:A4)");
    store.setCellRaw(2, 0, "5");
    expect(store.getEvaluatedValue(4, 0)).toBe(35);

    // Undo value edit + undo row insert
    store.undo();
    store.undo();
    expect(store.getRawInputText(3, 0)).toBe("=SUM(A2:A3)");
    expect(store.getEvaluatedValue(3, 0)).toBe(30);

    // Cross-sheet formula updated when sheet renamed
    const expensesId = store.getActiveSheet().id;
    store.addSheet("Summary");
    store.setCellRaw(0, 0, "=SUM(Expenses!A2:A3)");
    expect(store.getEvaluatedValue(0, 0)).toBe(30);
    expect(store.renameSheet(expensesId, "Dec 2026")).toBe(true);
    expect(store.getRawInputText(0, 0)).toBe("=SUM('Dec 2026'!A2:A3)");
    expect(store.getEvaluatedValue(0, 0)).toBe(30);
  });

  it("sorts rows while respecting frozen header row and keeping blanks at bottom", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ frozenRows: 1 }));
    store.setCellRaw(0, 0, "Item");
    store.setCellRaw(0, 1, "Cost");
    store.setCellRaw(1, 0, "Rent");
    store.setCellRaw(1, 1, "1200");
    store.setCellRaw(2, 0, "Coffee");
    store.setCellRaw(2, 1, "5");
    store.setCellRaw(3, 0, "Internet");
    store.setCellRaw(3, 1, "60");

    store.sortByColumn(1, "asc");
    expect(store.getEvaluatedValue(0, 0)).toBe("Item");
    expect(store.getEvaluatedValue(1, 0)).toBe("Coffee");
    expect(store.getEvaluatedValue(2, 0)).toBe("Internet");
    expect(store.getEvaluatedValue(3, 0)).toBe("Rent");

    store.undo();
    expect(store.getEvaluatedValue(1, 0)).toBe("Rent");
  });

  it("supports drag-fill progressions, internal copy/paste shifting, summary stats, and find", () => {
    const store = new WorkbookStore(createEmptyWorkbook());
    store.setCellRaw(0, 0, "10");
    store.setCellRaw(1, 0, "20");
    store.fillRange(
      { start: { row: 0, col: 0 }, end: { row: 1, col: 0 } },
      { start: { row: 0, col: 0 }, end: { row: 4, col: 0 } },
    );
    expect(store.getEvaluatedValue(2, 0)).toBe(30);
    expect(store.getEvaluatedValue(4, 0)).toBe(50);

    // Formula paste shifts relative refs
    store.setCellRaw(0, 1, "=A1*2");
    const block = store.copyRange({
      start: { row: 0, col: 1 },
      end: { row: 0, col: 1 },
    });
    store.pasteInternalBlock({ row: 1, col: 1 }, block, { row: 0, col: 1 });
    expect(store.getRawInputText(1, 1)).toBe("=A2*2");
    expect(store.getEvaluatedValue(1, 1)).toBe(40);

    // Selection summary stats
    store.setSelection({ row: 0, col: 0 }, { row: 4, col: 0 });
    const summary = store.getSelectionSummary();
    expect(summary).toEqual({
      count: 5,
      numericCount: 5,
      sum: 150,
      average: 30,
      min: 10,
      max: 50,
    });

    // Find matches
    expect(store.findMatches("40")).toEqual([{ row: 1, col: 1 }, { row: 3, col: 0 }]);
  });

  it("applies outer and inner border presets atomically with undo", () => {
    const store = new WorkbookStore(createEmptyWorkbook());
    store.setSelection({ row: 0, col: 0 }, { row: 1, col: 1 });
    store.applyRangeBorders("outer", "medium", "blue");

    expect(store.getCellData(0, 0)?.s?.borders).toEqual({
      top: { style: "medium", color: "blue" },
      left: { style: "medium", color: "blue" },
    });
    expect(store.getCellData(1, 1)?.s?.borders).toEqual({
      bottom: { style: "medium", color: "blue" },
      right: { style: "medium", color: "blue" },
    });

    store.applyRangeBorders("clear", "thin");
    expect(store.getCellData(0, 0)?.s?.borders).toBeUndefined();

    store.undo();
    expect(store.getCellData(0, 0)?.s?.borders?.top?.style).toBe("medium");
  });

  it("reorders rows, columns, and cell ranges while rewriting formulas and preserving undo", () => {
    const store = new WorkbookStore(createEmptyWorkbook());
    store.setCellRaw(0, 0, "A");
    store.setCellRaw(0, 1, "B");
    store.setCellRaw(0, 2, "C");
    store.setCellRaw(1, 0, "10");
    store.setCellRaw(1, 1, "20");
    store.setCellRaw(1, 2, "=A2+B2");
    store.setColumnWidth(0, 200);

    // Move column A (index 0) after column B (toIndex = 2)
    store.moveCols(0, 1, 2);
    expect(store.getEvaluatedValue(0, 0)).toBe("B");
    expect(store.getEvaluatedValue(0, 1)).toBe("A");
    expect(store.getActiveSheet().columns?.["1"]?.width).toBe(200);
    expect(store.getRawInputText(1, 2)).toBe("=B2+A2");
    expect(store.getEvaluatedValue(1, 2)).toBe(30);

    store.undo();
    expect(store.getEvaluatedValue(0, 0)).toBe("A");
    expect(store.getRawInputText(1, 2)).toBe("=A2+B2");

    // Move rows: move row 1 above row 0 and verify custom row height moves with it
    store.setRowHeight(1, 84);
    store.moveRows(1, 1, 0);
    expect(store.getEvaluatedValue(0, 0)).toBe(10);
    expect(store.getEvaluatedValue(1, 0)).toBe("A");
    expect(store.getEvaluatedValue(0, 2)).toBe(30);
    expect(store.getActiveSheet().rows?.["0"]?.height).toBe(84);
    expect(store.getActiveSheet().rows?.["1"]?.height).toBeUndefined();

    store.undo();
    expect(store.getActiveSheet().rows?.["1"]?.height).toBe(84);
    store.undo();
    // Move cell range
    store.moveRange(
      { start: { row: 1, col: 0 }, end: { row: 1, col: 1 } },
      { row: 3, col: 0 },
    );
    expect(store.getEvaluatedValue(1, 0)).toBeNull();
    expect(store.getEvaluatedValue(3, 0)).toBe(10);
    expect(store.getEvaluatedValue(3, 1)).toBe(20);
  });

  it("resizes grid dimensions while clamping shrinks at the last cell with content", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 10, colCount: 6 }));
    store.setCellRaw(3, 2, "Keep me");
    // Style-only cell further out should not block shrinking
    store.updateRangeStyle(
      () => ({ bold: true }),
      { start: { row: 7, col: 4 }, end: { row: 7, col: 4 } },
    );

    // Grow both dimensions atomically
    store.resizeGrid(15, 9);
    expect(store.getActiveSheet().rowCount).toBe(15);
    expect(store.getActiveSheet().colCount).toBe(9);

    // Attempt to shrink past content at (row 3, col 2) -> clamped to (4 rows, 3 cols)
    store.resizeGrid(1, 1);
    expect(store.getActiveSheet().rowCount).toBe(4);
    expect(store.getActiveSheet().colCount).toBe(3);
    expect(store.getEvaluatedValue(3, 2)).toBe("Keep me");
    expect(store.getCellData(7, 4)).toBeUndefined();

    // Single undo restores pre-shrink dimensions
    store.undo();
    expect(store.getActiveSheet().rowCount).toBe(15);
    expect(store.getActiveSheet().colCount).toBe(9);
  });

  it("preserves currency, percent, auto, and non-numeric types when adjusting decimals", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 6, colCount: 5 }));
    // Column 0: column-level USD currency format
    store.setColumnFormat(0, { type: "currency", currency: "USD", decimals: 2 });
    store.setCellRaw(0, 0, "1200");
    // Column 1: column-level percent format (no explicit decimals -> defaults to 1)
    store.setColumnFormat(1, { type: "percent" });
    store.setCellRaw(0, 1, "0.952");
    // Column 2: plain auto integer
    store.setCellRaw(0, 2, "7");
    // Column 3: explicit date cell
    store.setCellRaw(0, 3, "2027-01-10");
    store.updateRangeStyle(
      () => ({ format: { type: "date" } }),
      { start: { row: 0, col: 3 }, end: { row: 0, col: 3 } },
    );

    // Increase decimals across all 4 cells
    store.adjustRangeDecimals(1, 2, { start: { row: 0, col: 0 }, end: { row: 0, col: 3 } });
    expect(store.getCellData(0, 0)?.s?.format).toEqual({
      type: "currency",
      currency: "USD",
      decimals: 3,
    });
    expect(store.getCellData(0, 1)?.s?.format).toEqual({
      type: "percent",
      decimals: 2,
    });
    expect(store.getCellData(0, 2)?.s?.format).toEqual({
      type: "auto",
      decimals: 1,
    });
    expect(store.getCellData(0, 3)?.s?.format).toEqual({
      type: "date",
    });

    // Decrease decimals back down
    store.adjustRangeDecimals(-1, 2, { start: { row: 0, col: 0 }, end: { row: 0, col: 2 } });
    expect(store.getCellData(0, 0)?.s?.format).toEqual({
      type: "currency",
      currency: "USD",
      decimals: 2,
    });
    expect(store.getCellData(0, 1)?.s?.format).toEqual({
      type: "percent",
      decimals: 1,
    });
    expect(store.getCellData(0, 2)?.s?.format).toEqual({
      type: "auto",
      decimals: 0,
    });
  });
});
