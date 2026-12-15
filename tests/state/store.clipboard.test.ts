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

describe("WorkbookStore clipboard, fill, and moveRange", () => {
  it("copies and pastes internal blocks with shifted relative and anchored absolute refs", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 6, colCount: 6 }));
    store.setCellRaw(0, 0, "10");
    store.setCellRaw(1, 0, "25");
    store.setCellRaw(0, 1, "=A1+$A$1");
    store.updateRangeStyle(
      () => ({ bold: true }),
      { start: { row: 0, col: 1 }, end: { row: 0, col: 1 } },
    );

    const block = store.copyRange({
      start: { row: 0, col: 1 },
      end: { row: 0, col: 1 },
    });

    expectUndoRedo(
      store,
      () => store.pasteInternalBlock({ row: 1, col: 2 }, block, { row: 0, col: 1 }),
      () => {
        expect(store.getRawInputText(1, 2)).toBe("=B2+$A$1");
        expect(store.getCellData(1, 2)?.s?.bold).toBe(true);
      },
    );
  });

  it("pastes a text matrix with type parsing and undo/redo", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 5, colCount: 5 }));

    expectUndoRedo(
      store,
      () =>
        store.pasteTextMatrix({ row: 1, col: 1 }, [
          ["Item", "Cost"],
          ["Tea", "$4.50"],
          ["Tax", "=C3*0.1"],
        ]),
      () => {
        expect(store.getEvaluatedValue(1, 1)).toBe("Item");
        expect(store.getEvaluatedValue(2, 2)).toBe(4.5);
        expect(store.getEvaluatedValue(3, 2)).toBeCloseTo(0.45);
      },
    );
  });

  it("fills numeric progressions and relative formulas horizontally and vertically", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 6, colCount: 5 }));
    store.setCellRaw(0, 0, "5");
    store.setCellRaw(1, 0, "10");
    store.setCellRaw(0, 1, "=A1*10");

    expectUndoRedo(
      store,
      () =>
        store.fillRange(
          { start: { row: 0, col: 0 }, end: { row: 1, col: 0 } },
          { start: { row: 0, col: 0 }, end: { row: 4, col: 0 } },
        ),
      () => {
        expect(store.getEvaluatedValue(2, 0)).toBe(15);
        expect(store.getEvaluatedValue(3, 0)).toBe(20);
        expect(store.getEvaluatedValue(4, 0)).toBe(25);
      },
    );

    expectUndoRedo(
      store,
      () =>
        store.fillRange(
          { start: { row: 0, col: 1 }, end: { row: 0, col: 1 } },
          { start: { row: 0, col: 1 }, end: { row: 4, col: 1 } },
        ),
      () => {
        expect(store.getRawInputText(3, 1)).toBe("=A4*10");
        expect(store.getEvaluatedValue(3, 1)).toBe(200);
      },
    );
  });

  it("moves a cell range while clearing the source and preserving styles/formulas", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 6, colCount: 5 }));
    store.setCellRaw(0, 0, "10");
    store.setCellRaw(0, 1, "=A1*3");
    store.updateRangeStyle(
      () => ({ bg: "green" }),
      { start: { row: 0, col: 0 }, end: { row: 0, col: 1 } },
    );

    expectUndoRedo(
      store,
      () =>
        store.moveRange(
          { start: { row: 0, col: 0 }, end: { row: 0, col: 1 } },
          { row: 2, col: 2 },
        ),
      () => {
        expect(store.getCellData(0, 0)).toBeUndefined();
        expect(store.getCellData(0, 1)).toBeUndefined();
        expect(store.getEvaluatedValue(2, 2)).toBe(10);
        expect(store.getCellData(2, 2)?.s?.bg).toBe("green");
        expect(store.getRawInputText(2, 3)).toBe("=A1*3");
      },
    );
  });
});
