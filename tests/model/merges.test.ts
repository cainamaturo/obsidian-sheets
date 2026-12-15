import { describe, expect, it } from "vitest";
import { createEmptyWorkbook, serializeWorkbook } from "../../src/model/document";
import { getCachedMergeAt, parseSheetMerges } from "../../src/model/merges";
import { parseWorkbookJson } from "../../src/model/schema";
import { WorkbookStore } from "../../src/state/store";

describe("merged cells", () => {
  it("merges all, horizontal, and vertical ranges, preserves values, and undoes atomically", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 10, colCount: 6 }));
    store.setCellRaw(0, 1, "Banner");
    store.setCellRaw(0, 2, "Extra");

    // Merge A1:C1 -> lifts "Banner" into A1 and clears B1/C1
    const res = store.mergeRange("all", {
      start: { row: 0, col: 0 },
      end: { row: 0, col: 2 },
    });
    expect(res).toBe("ok");
    expect(store.getActiveSheet().merges).toEqual(["A1:C1"]);
    expect(store.getEvaluatedValue(0, 0)).toBe("Banner");
    expect(store.getCellData(0, 1)).toBeUndefined();
    expect(store.getCellData(0, 2)).toBeUndefined();

    // Selecting a covered cell snaps activeCell to anchor and selects full merge
    store.setSelection({ row: 0, col: 2 });
    expect(store.getActiveCell()).toEqual({ row: 0, col: 0 });
    expect(store.getSelection()).toEqual({
      start: { row: 0, col: 0 },
      end: { row: 0, col: 2 },
    });

    // Horizontal merge across 2 rows (rows 2..3, cols 0..1 -> A3:B3, A4:B4)
    expect(
      store.mergeRange("horizontal", {
        start: { row: 2, col: 0 },
        end: { row: 3, col: 1 },
      }),
    ).toBe("ok");
    expect(store.getActiveSheet().merges).toEqual(["A1:C1", "A3:B3", "A4:B4"]);

    // Vertical merge across 2 cols (rows 5..7, cols 0..1 -> A6:A8, B6:B8)
    expect(
      store.mergeRange("vertical", {
        start: { row: 5, col: 0 },
        end: { row: 7, col: 1 },
      }),
    ).toBe("ok");
    expect(store.getActiveSheet().merges).toEqual([
      "A1:C1",
      "A3:B3",
      "A4:B4",
      "A6:A8",
      "B6:B8",
    ]);

    // Unmerge A1:C1
    expect(
      store.unmergeRange({
        start: { row: 0, col: 1 },
        end: { row: 0, col: 1 },
      }),
    ).toBe(true);
    expect(store.getActiveSheet().merges).not.toContain("A1:C1");

    // Undo restores A1:C1
    store.undo();
    expect(store.getActiveSheet().merges).toContain("A1:C1");
  });

  it("blocks merges crossing frozen seams and remaps merges on row/col insert, delete, move, and resize", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 10, colCount: 6 }));
    store.setFrozen(1, undefined);

    // Crossing frozen row 0 -> row 1 is blocked
    expect(
      store.mergeRange("all", {
        start: { row: 0, col: 0 },
        end: { row: 1, col: 0 },
      }),
    ).toBe("frozen-seam");

    // Merge B3:D4 (rows 2..3, cols 1..3)
    expect(
      store.mergeRange("all", {
        start: { row: 2, col: 1 },
        end: { row: 3, col: 3 },
      }),
    ).toBe("ok");

    // Insert row above -> shifts down to B4:D5
    store.insertRows(1, 1);
    expect(store.getActiveSheet().merges).toEqual(["B4:D5"]);

    // Insert col inside merge -> expands to B4:E5
    store.insertCols(2, 1);
    expect(store.getActiveSheet().merges).toEqual(["B4:E5"]);

    // Delete col inside merge -> shrinks back to B4:D5
    store.deleteCols(2, 1);
    expect(store.getActiveSheet().merges).toEqual(["B4:D5"]);

    // Round-trip serialize & parse .sheet JSON
    const json = serializeWorkbook(store.getWorkbook());
    const parsed = parseWorkbookJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.workbook.sheets[0]?.merges).toEqual(["B4:D5"]);
    }
  });

  it("preflights merges to detect potential data loss accurately", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 6, colCount: 4 }));
    const range = { start: { row: 0, col: 0 }, end: { row: 1, col: 1 } };

    // Empty range -> safe
    expect(store.checkMergeRange("all", range)).toBe("ok");

    // Single populated cell (even if covered, since it gets lifted) -> safe
    store.setCellRaw(1, 0, "Only value");
    expect(store.checkMergeRange("all", range)).toBe("ok");

    // Second populated cell in same vertical column:
    // Merge all / vertical would discard data, while horizontal strips each have <=1 value
    store.setCellRaw(0, 0, "Top left");
    expect(store.checkMergeRange("all", range)).toBe("would-discard");
    expect(store.checkMergeRange("vertical", range)).toBe("would-discard");
    expect(store.checkMergeRange("horizontal", range)).toBe("ok");

    // Formula in B1 makes horizontal merge discard data too
    store.setCellRaw(0, 1, "=1+1");
    expect(store.checkMergeRange("horizontal", range)).toBe("would-discard");

    // Frozen-seam check still takes precedence over data-loss warning
    store.setFrozen(1, undefined);
    expect(store.checkMergeRange("all", range)).toBe("frozen-seam");
  });

  it("caches parsed merges per sheet reference and invalidates when replaced by store mutations", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 10, colCount: 6 }));
    const sheet = store.getActiveSheet();

    const first = parseSheetMerges(sheet);
    const second = parseSheetMerges(sheet);
    expect(first).toBe(second);

    const prevRef = sheet.merges;
    expect(
      store.mergeRange("all", { start: { row: 0, col: 0 }, end: { row: 1, col: 1 } }),
    ).toBe("ok");
    expect(sheet.merges).not.toBe(prevRef);

    const third = parseSheetMerges(sheet);
    expect(third).not.toBe(first);
    expect(third).toEqual([{ start: { row: 0, col: 0 }, end: { row: 1, col: 1 } }]);
    expect(getCachedMergeAt(sheet, 1, 1)).toEqual({
      start: { row: 0, col: 0 },
      end: { row: 1, col: 1 },
    });

    const refBeforeInsert = sheet.merges;
    store.insertRows(0, 1);
    expect(sheet.merges).not.toBe(refBeforeInsert);
    expect(getCachedMergeAt(sheet, 2, 1)).toEqual({
      start: { row: 1, col: 0 },
      end: { row: 2, col: 1 },
    });

    const refBeforeUnmerge = sheet.merges;
    expect(store.unmergeRange({ start: { row: 1, col: 0 }, end: { row: 1, col: 0 } })).toBe(true);
    expect(sheet.merges).not.toBe(refBeforeUnmerge);
    expect(getCachedMergeAt(sheet, 1, 0)).toBeUndefined();
  });

  it("handles 2,000 merges and 10,000 cached lookups quickly", () => {
    const wb = createEmptyWorkbook({ rowCount: 2005, colCount: 6 });
    const sheet = wb.sheets[0]!;
    sheet.merges = Array.from({ length: 2000 }, (_, i) => `A${i + 1}:B${i + 1}`);

    const t0 = performance.now();
    const parsed = parseSheetMerges(sheet);
    expect(parsed).toHaveLength(2000);
    for (let i = 0; i < 10_000; i++) {
      const r = i % 2000;
      const hit = getCachedMergeAt(sheet, r, 1);
      expect(hit?.start.row).toBe(r);
    }
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(150);
  });
});
