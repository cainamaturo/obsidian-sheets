import { describe, expect, it } from "vitest";
import {
  createEmptySheet,
  createEmptyWorkbook,
  serializeWorkbook,
} from "../../src/model/document";
import { isCellError } from "../../src/model/types";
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

describe("WorkbookStore sheet lifecycle operations", () => {
  it("adds, duplicates, switches, and appends sheets with exact undo/redo", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ sheetName: "First" }));
    const firstId = store.getActiveSheet().id;
    store.setCellRaw(0, 0, "42");

    let secondId = "";
    expectUndoRedo(
      store,
      () => {
        const added = store.addSheet("Second", { rowCount: 8, colCount: 3, frozenRows: 1 });
        secondId = added.id;
      },
      () => {
        expect(store.getWorkbook().sheets).toHaveLength(2);
        expect(store.getActiveSheet().name).toBe("Second");
        expect(store.getActiveSheet().rowCount).toBe(8);
        expect(store.getActiveSheet().frozenRows).toBe(1);
      },
    );

    store.setActiveSheet(firstId);
    expect(store.getActiveSheet().id).toBe(firstId);

    expectUndoRedo(
      store,
      () => {
        const dup = store.duplicateSheet(firstId);
        expect(dup).toBeDefined();
      },
      () => {
        expect(store.getWorkbook().sheets).toHaveLength(3);
        expect(store.getActiveSheet().name).toBe("First copy");
        expect(store.getEvaluatedValue(0, 0)).toBe(42);
      },
    );

    const extra = createEmptySheet("Imported");
    extra.cells["A1"] = { v: "Hello" };
    // Deliberately collide id and name to test deduplication
    extra.id = secondId;
    const extraDupName = createEmptySheet("First");

    expectUndoRedo(
      store,
      () => {
        const inserted = store.appendSheets([extra, extraDupName]);
        expect(inserted).toHaveLength(2);
      },
      () => {
        expect(store.getWorkbook().sheets).toHaveLength(5);
        expect(store.getActiveSheet().name).toBe("Imported");
        expect(store.getActiveSheet().id).not.toBe(secondId);
      },
    );
  });

  it("renames sheets and rewrites cross-sheet formulas, and deletes sheets safely", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ sheetName: "Data" }));
    const dataId = store.getActiveSheet().id;
    store.setCellRaw(0, 0, "99");

    const summary = store.addSheet("Summary");
    store.setCellRaw(0, 0, "=Data!A1+1");
    expect(store.getEvaluatedValue(0, 0)).toBe(100);

    // Reject empty or colliding names
    expect(store.renameSheet(dataId, "   ")).toBe(false);
    expect(store.renameSheet(dataId, "summary")).toBe(false);

    expectUndoRedo(
      store,
      () => expect(store.renameSheet(dataId, "Q1 Sales")).toBe(true),
      () => {
        expect(store.getRawInputText(0, 0, store.getWorkbook().sheets[1])).toBe(
          "='Q1 Sales'!A1+1",
        );
        expect(store.getEvaluatedValue(0, 0, store.getWorkbook().sheets[1])).toBe(100);
      },
    );

    expectUndoRedo(
      store,
      () => expect(store.deleteSheet(dataId)).toBe(true),
      () => {
        expect(store.getWorkbook().sheets).toHaveLength(1);
        expect(store.getActiveSheet().id).toBe(summary.id);
        const val = store.getEvaluatedValue(0, 0);
        expect(isCellError(val) && val.code === "#REF!").toBe(true);
      },
    );

    // Refuses to delete the last remaining sheet
    expect(store.deleteSheet(summary.id)).toBe(false);
  });
});
