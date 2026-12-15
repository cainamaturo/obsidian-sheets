import { describe, expect, it } from "vitest";
import { createEmptyWorkbook, serializeWorkbook } from "../../src/model/document";
import { isCellError } from "../../src/model/types";
import { WorkbookStore } from "../../src/state/store";

function expectUndoRedoRoundtrip(
  store: WorkbookStore,
  mutate: () => void,
  verifyMutated: () => void,
): void {
  const before = serializeWorkbook(store.getWorkbook());
  mutate();
  const after = serializeWorkbook(store.getWorkbook());
  verifyMutated();

  expect(store.undo()).toBe(true);
  expect(serializeWorkbook(store.getWorkbook())).toBe(before);

  expect(store.redo()).toBe(true);
  expect(serializeWorkbook(store.getWorkbook())).toBe(after);
  verifyMutated();
}

describe("WorkbookStore structural mutations", () => {
  it("inserts and deletes rows while updating formulas, merges, frozen rows, and cross-sheet refs", () => {
    const store = new WorkbookStore(
      createEmptyWorkbook({ sheetName: "Main", rowCount: 6, colCount: 4, frozenRows: 1 }),
    );
    const mainId = store.getActiveSheet().id;
    store.setCellRaw(0, 0, "Header");
    store.setCellRaw(1, 0, "10");
    store.setCellRaw(2, 0, "20");
    store.setCellRaw(3, 0, "=SUM(A2:A3)");
    store.setRowHeight(2, 48);
    expect(store.mergeRange("all", { start: { row: 1, col: 1 }, end: { row: 2, col: 2 } })).toBe("ok");

    store.addSheet("Summary", { rowCount: 4, colCount: 4 });
    store.setCellRaw(0, 0, "=Main!A4");
    store.setCellRaw(0, 1, "=Main!A2");
    store.setActiveSheet(mainId);

    // Insert 2 rows at row 2 (pushes A3 -> A5, formula A4 -> A6, expands merge B2:C3 -> B2:C5)
    expectUndoRedoRoundtrip(
      store,
      () => store.insertRows(2, 2),
      () => {
        expect(store.getActiveSheet().rowCount).toBe(8);
        expect(store.getEvaluatedValue(4, 0)).toBe(20);
        expect(store.getRawInputText(5, 0)).toBe("=SUM(A2:A5)");
        expect(store.getEvaluatedValue(5, 0)).toBe(30);
        expect(store.getActiveSheet().rows?.["4"]?.height).toBe(48);
        expect(store.getActiveSheet().merges).toEqual(["B2:C5"]);
        const summary = store.getWorkbook().sheets[1]!;
        expect(store.getRawInputText(0, 0, summary)).toBe("=Main!A6");
        expect(store.getEvaluatedValue(0, 0, summary)).toBe(30);
      },
    );

    // Delete row 1 (which deletes Main!A2 directly and turns Summary!B1 into #REF!)
    expectUndoRedoRoundtrip(
      store,
      () => store.deleteRows(1, 1),
      () => {
        expect(store.getActiveSheet().rowCount).toBe(7);
        const summary = store.getWorkbook().sheets[1]!;
        expect(store.getRawInputText(0, 1, summary)).toBe("=#REF!");
        expect(isCellError(store.getEvaluatedValue(0, 1, summary))).toBe(true);
        expect(store.getActiveSheet().merges).toEqual(["B2:C4"]);
      },
    );
  });

  it("inserts and deletes columns while updating formulas, merges, and cross-sheet refs", () => {
    const store = new WorkbookStore(
      createEmptyWorkbook({ sheetName: "Data", rowCount: 5, colCount: 5 }),
    );
    const dataId = store.getActiveSheet().id;
    store.setCellRaw(0, 0, "5");
    store.setCellRaw(0, 1, "15");
    store.setCellRaw(0, 2, "=SUM(A1:B1)");
    store.setColumnWidth(1, 140);
    expect(store.mergeRange("all", { start: { row: 1, col: 0 }, end: { row: 1, col: 1 } })).toBe("ok");

    store.addSheet("Ref", { rowCount: 3, colCount: 3 });
    store.setCellRaw(0, 0, "=Data!C1");
    store.setCellRaw(0, 1, "=Data!B1");
    store.setActiveSheet(dataId);

    expectUndoRedoRoundtrip(
      store,
      () => store.insertCols(1, 1),
      () => {
        expect(store.getActiveSheet().colCount).toBe(6);
        expect(store.getEvaluatedValue(0, 2)).toBe(15);
        expect(store.getRawInputText(0, 3)).toBe("=SUM(A1:C1)");
        expect(store.getEvaluatedValue(0, 3)).toBe(20);
        expect(store.getActiveSheet().columns?.["2"]?.width).toBe(140);
        expect(store.getActiveSheet().merges).toEqual(["A2:C2"]);
        const ref = store.getWorkbook().sheets[1]!;
        expect(store.getRawInputText(0, 0, ref)).toBe("=Data!D1");
        expect(store.getRawInputText(0, 1, ref)).toBe("=Data!C1");
      },
    );

    // Delete column C (index 2, where value 15 and Ref!B1 target live)
    expectUndoRedoRoundtrip(
      store,
      () => store.deleteCols(2, 1),
      () => {
        expect(store.getActiveSheet().colCount).toBe(5);
        expect(store.getActiveSheet().merges).toEqual(["A2:B2"]);
        const ref = store.getWorkbook().sheets[1]!;
        expect(store.getRawInputText(0, 1, ref)).toBe("=#REF!");
      },
    );
  });

  it("moves rows and columns while remapping formulas, merges, metadata, and cross-sheet refs", () => {
    const store = new WorkbookStore(
      createEmptyWorkbook({ sheetName: "Budget", rowCount: 6, colCount: 5 }),
    );
    const budgetId = store.getActiveSheet().id;
    store.setCellRaw(0, 0, "100");
    store.setCellRaw(1, 0, "200");
    store.setCellRaw(2, 0, "=A1+A2");
    store.setRowHeight(0, 52);
    expect(store.mergeRange("all", { start: { row: 0, col: 1 }, end: { row: 0, col: 2 } })).toBe("ok");

    store.addSheet("Mirror", { rowCount: 3, colCount: 3 });
    store.setCellRaw(0, 0, "=Budget!A1");
    store.setActiveSheet(budgetId);

    // Move row 0 to after row 1 (toIndex = 2 -> row 0 becomes row 1)
    expectUndoRedoRoundtrip(
      store,
      () => store.moveRows(0, 1, 2),
      () => {
        expect(store.getEvaluatedValue(0, 0)).toBe(200);
        expect(store.getEvaluatedValue(1, 0)).toBe(100);
        expect(store.getActiveSheet().rows?.["1"]?.height).toBe(52);
        expect(store.getActiveSheet().merges).toEqual(["B2:C2"]);
        expect(store.getRawInputText(2, 0)).toBe("=A2+A1");
        expect(store.getEvaluatedValue(2, 0)).toBe(300);
        const mirror = store.getWorkbook().sheets[1]!;
        expect(store.getRawInputText(0, 0, mirror)).toBe("=Budget!A2");
      },
    );

    // Move col 0 after col 1 (toIndex = 2)
    store.setColumnWidth(0, 175);
    expectUndoRedoRoundtrip(
      store,
      () => store.moveCols(0, 1, 2),
      () => {
        expect(store.getEvaluatedValue(0, 1)).toBe(200);
        expect(store.getActiveSheet().columns?.["1"]?.width).toBe(175);
        expect(store.getRawInputText(2, 1)).toBe("=B2+B1");
      },
    );
  });

  it("resizes grid and updates column/row metadata with exact undo/redo", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 6, colCount: 5 }));
    store.setCellRaw(2, 1, "Anchor");
    expect(store.mergeRange("all", { start: { row: 3, col: 2 }, end: { row: 4, col: 3 } })).toBe("ok");

    expectUndoRedoRoundtrip(
      store,
      () => store.resizeGrid(2, 2),
      () => {
        // Clamped at content at (2, 1) -> 3 rows, 2 cols; merge outside bounds is removed
        expect(store.getActiveSheet().rowCount).toBe(3);
        expect(store.getActiveSheet().colCount).toBe(2);
        expect(store.getActiveSheet().merges).toBeUndefined();
      },
    );

    expectUndoRedoRoundtrip(
      store,
      () => store.setColumnFormat(0, { type: "percent", decimals: 1 }),
      () => {
        expect(store.getActiveSheet().columns?.["0"]?.format).toEqual({
          type: "percent",
          decimals: 1,
        });
      },
    );

    expectUndoRedoRoundtrip(
      store,
      () => store.setColumnAlign(0, "center"),
      () => {
        expect(store.getActiveSheet().columns?.["0"]?.align).toBe("center");
      },
    );

    expectUndoRedoRoundtrip(
      store,
      () => store.setRowHeight(1, 64),
      () => {
        expect(store.getActiveSheet().rows?.["1"]?.height).toBe(64);
      },
    );
  });
});
