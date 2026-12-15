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

describe("WorkbookStore merge operations", () => {
  it("preflights checkMergeRange across ok, noop, frozen-seam, and would-discard", () => {
    const store = new WorkbookStore(
      createEmptyWorkbook({ rowCount: 6, colCount: 6, frozenRows: 1 }),
    );
    store.setFrozen(1, 1);
    expect(
      store.checkMergeRange("all", {
        start: { row: 2, col: 2 },
        end: { row: 2, col: 2 },
      }),
    ).toBe("noop");

    expect(
      store.checkMergeRange("all", {
        start: { row: 0, col: 1 },
        end: { row: 1, col: 2 },
      }),
    ).toBe("frozen-seam");

    expect(
      store.checkMergeRange("all", {
        start: { row: 1, col: 0 },
        end: { row: 2, col: 1 },
      }),
    ).toBe("frozen-seam");

    store.setCellRaw(2, 2, "A");
    expect(
      store.checkMergeRange("all", {
        start: { row: 2, col: 2 },
        end: { row: 3, col: 3 },
      }),
    ).toBe("ok");

    store.setCellRaw(2, 3, "B");
    expect(
      store.checkMergeRange("all", {
        start: { row: 2, col: 2 },
        end: { row: 3, col: 3 },
      }),
    ).toBe("would-discard");
  });

  it("merges all, horizontal, vertical, and unmerges with exact undo/redo", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 8, colCount: 6 }));
    store.setCellRaw(0, 1, "Title");
    store.setCellRaw(0, 2, "Ignored");

    expectUndoRedo(
      store,
      () =>
        expect(
          store.mergeRange("all", {
            start: { row: 0, col: 0 },
            end: { row: 1, col: 2 },
          }),
        ).toBe("ok"),
      () => {
        expect(store.getMerges()).toHaveLength(1);
        expect(store.getEvaluatedValue(0, 0)).toBe("Title");
        expect(store.getMergeAt(1, 2)).toEqual({
          start: { row: 0, col: 0 },
          end: { row: 1, col: 2 },
        });
        expect(store.hasMergeInRange({ start: { row: 1, col: 2 }, end: { row: 2, col: 3 } })).toBe(
          true,
        );
      },
    );

    // Selecting covered cell snaps activeCell & selection to full merge
    store.setSelection({ row: 1, col: 2 });
    expect(store.getActiveCell()).toEqual({ row: 0, col: 0 });
    expect(store.getSelection()).toEqual({
      start: { row: 0, col: 0 },
      end: { row: 1, col: 2 },
    });

    expectUndoRedo(
      store,
      () =>
        expect(
          store.mergeRange("horizontal", {
            start: { row: 3, col: 0 },
            end: { row: 4, col: 2 },
          }),
        ).toBe("ok"),
      () => {
        expect(store.getActiveSheet().merges).toEqual(["A1:C2", "A4:C4", "A5:C5"]);
      },
    );

    expectUndoRedo(
      store,
      () =>
        expect(
          store.mergeRange("vertical", {
            start: { row: 5, col: 0 },
            end: { row: 7, col: 1 },
          }),
        ).toBe("ok"),
      () => {
        expect(store.getActiveSheet().merges).toContain("A6:A8");
        expect(store.getActiveSheet().merges).toContain("B6:B8");
      },
    );

    expectUndoRedo(
      store,
      () =>
        expect(
          store.unmergeRange({
            start: { row: 1, col: 1 },
            end: { row: 1, col: 1 },
          }),
        ).toBe(true),
      () => {
        expect(store.getMergeAt(0, 0)).toBeUndefined();
      },
    );
  });
});
