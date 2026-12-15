import { describe, expect, it } from "vitest";
import { createEmptyWorkbook, serializeWorkbook } from "../../src/model/document";
import { WorkbookStore } from "../../src/state/store";

function expectUndoRedo(
  store: WorkbookStore,
  mutate: () => void,
  verify: () => void,
): void {
  const before = serializeWorkbook(store.getWorkbook());
  mutate();
  const after = serializeWorkbook(store.getWorkbook());
  verify();
  expect(store.undo()).toBe(true);
  expect(serializeWorkbook(store.getWorkbook())).toBe(before);
  expect(store.redo()).toBe(true);
  expect(serializeWorkbook(store.getWorkbook())).toBe(after);
  verify();
}

describe("WorkbookStore sort, frozen, summary, find, and dirty state", () => {
  it("sorts ascending and descending with frozen header, blanks at bottom, and shifted intra-row formulas", () => {
    const store = new WorkbookStore(
      createEmptyWorkbook({ rowCount: 6, colCount: 3, frozenRows: 1 }),
    );
    store.setCellRaw(0, 0, "Name");
    store.setCellRaw(0, 1, "Score");
    store.setCellRaw(0, 2, "Double");

    store.setCellRaw(1, 0, "Zed");
    store.setCellRaw(1, 1, "30");
    store.setCellRaw(1, 2, "=B2*2");

    store.setCellRaw(2, 0, "Amy");
    store.setCellRaw(2, 1, "10");
    store.setCellRaw(2, 2, "=B3*2");

    // Row 3 is blank in col 1
    store.setCellRaw(3, 0, "BlankScore");

    store.setCellRaw(4, 0, "Bob");
    store.setCellRaw(4, 1, "20");
    store.setCellRaw(4, 2, "=B5*2");

    expectUndoRedo(
      store,
      () => store.sortByColumn(1, "asc"),
      () => {
        expect(store.getEvaluatedValue(0, 0)).toBe("Name");
        expect(store.getEvaluatedValue(1, 0)).toBe("Amy");
        expect(store.getEvaluatedValue(1, 2)).toBe(20);
        expect(store.getEvaluatedValue(2, 0)).toBe("Bob");
        expect(store.getEvaluatedValue(2, 2)).toBe(40);
        expect(store.getEvaluatedValue(3, 0)).toBe("Zed");
        expect(store.getEvaluatedValue(3, 2)).toBe(60);
        expect(store.getEvaluatedValue(4, 0)).toBe("BlankScore");
      },
    );

    expectUndoRedo(
      store,
      () => store.sortByColumn(1, "desc"),
      () => {
        expect(store.getEvaluatedValue(1, 0)).toBe("Zed");
        expect(store.getEvaluatedValue(2, 0)).toBe("Bob");
        expect(store.getEvaluatedValue(3, 0)).toBe("Amy");
        expect(store.getEvaluatedValue(4, 0)).toBe("BlankScore");
      },
    );
  });

  it("sets frozen rows/cols and removes crossing merges with undo/redo", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 6, colCount: 6 }));
    expect(store.mergeRange("all", { start: { row: 0, col: 0 }, end: { row: 1, col: 0 } })).toBe(
      "ok",
    );

    expectUndoRedo(
      store,
      () => store.setFrozen(1, 2),
      () => {
        expect(store.getActiveSheet().frozenRows).toBe(1);
        expect(store.getActiveSheet().frozenCols).toBe(2);
        // Merge crossing row 0 -> 1 was dropped
        expect(store.getActiveSheet().merges).toBeUndefined();
      },
    );
  });

  it("computes selection summary and finds raw/formatted matches", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 5, colCount: 3 }));
    store.setCellRaw(0, 0, "Label");
    store.setCellRaw(1, 0, "10");
    store.setCellRaw(2, 0, "20");
    store.setCellRaw(3, 0, "=1/0"); // error cell
    store.setCellRaw(0, 1, "=SUM(A2:A3)");

    store.setSelection({ row: 0, col: 0 }, { row: 4, col: 0 });
    expect(store.getSelectionSummary()).toEqual({
      count: 4,
      numericCount: 2,
      sum: 30,
      average: 15,
      min: 10,
      max: 20,
    });

    expect(store.findMatches("sum")).toEqual([{ row: 0, col: 1 }]);
    expect(store.findMatches("30")).toEqual([{ row: 0, col: 1 }]);
    expect(store.findMatches("#div/0!")).toEqual([{ row: 3, col: 0 }]);
  });

  it("tracks dirty flag across edits, markSaved, undo/redo, and replaceWorkbook", () => {
    const store = new WorkbookStore(createEmptyWorkbook());
    expect(store.isDirty()).toBe(false);

    store.setCellRaw(0, 0, "Edited");
    expect(store.isDirty()).toBe(true);

    store.markSaved();
    expect(store.isDirty()).toBe(false);

    expect(store.undo()).toBe(true);
    expect(store.isDirty()).toBe(true);

    expect(store.redo()).toBe(true);
    expect(store.isDirty()).toBe(true);

    const fresh = createEmptyWorkbook({ sheetName: "Replaced" });
    store.replaceWorkbook(fresh);
    expect(store.isDirty()).toBe(false);
    expect(store.canUndo()).toBe(false);
    expect(store.getActiveSheet().name).toBe("Replaced");
  });
});
