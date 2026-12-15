import { describe, expect, it } from "vitest";
import { createEmptyWorkbook, serializeWorkbook } from "../../src/model/document";
import { WorkbookStore, type BorderPreset } from "../../src/state/store";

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

describe("WorkbookStore cell, style, decimal, and border operations", () => {
  it("parses and stores number, currency, percent, date, boolean, text, formula, and clearing", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 10, colCount: 4 }));

    expectUndoRedo(
      store,
      () => store.setCellRaw(0, 0, "42.5"),
      () => expect(store.getEvaluatedValue(0, 0)).toBe(42.5),
    );
    expectUndoRedo(
      store,
      () => store.setCellRaw(1, 0, "$120.75"),
      () => {
        expect(store.getEvaluatedValue(1, 0)).toBe(120.75);
        expect(store.getCellData(1, 0)?.s?.format?.type).toBe("currency");
      },
    );
    expectUndoRedo(
      store,
      () => store.setCellRaw(2, 0, "25%"),
      () => {
        expect(store.getEvaluatedValue(2, 0)).toBe(0.25);
        expect(store.getCellData(2, 0)?.s?.format?.type).toBe("percent");
      },
    );
    expectUndoRedo(
      store,
      () => store.setCellRaw(3, 0, "2026-12-15"),
      () => {
        expect(store.getEvaluatedValue(3, 0)).toBe("2026-12-15");
        expect(store.getCellData(3, 0)?.s?.format?.type).toBe("date");
      },
    );
    expectUndoRedo(
      store,
      () => store.setCellRaw(4, 0, "true"),
      () => expect(store.getEvaluatedValue(4, 0)).toBe(true),
    );
    expectUndoRedo(
      store,
      () => store.setCellRaw(5, 0, "Hello"),
      () => expect(store.getEvaluatedValue(5, 0)).toBe("Hello"),
    );
    expectUndoRedo(
      store,
      () => store.setCellRaw(6, 0, "=A1+A2"),
      () => {
        expect(store.getRawInputText(6, 0)).toBe("=A1+A2");
        expect(store.getEvaluatedValue(6, 0)).toBe(163.25);
      },
    );
    expectUndoRedo(
      store,
      () => store.setCellRaw(5, 0, ""),
      () => expect(store.getCellData(5, 0)).toBeUndefined(),
    );
  });

  it("clears values only vs values and styles", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 4, colCount: 4 }));
    store.setCellRaw(0, 0, "100");
    store.setCellRaw(0, 1, "200");
    store.updateRangeStyle(
      () => ({ bold: true, bg: "blue" }),
      { start: { row: 0, col: 0 }, end: { row: 0, col: 1 } },
    );

    expectUndoRedo(
      store,
      () =>
        store.clearRange(
          { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } },
          { clearStyles: false },
        ),
      () => {
        expect(store.getEvaluatedValue(0, 0)).toBeNull();
        expect(store.getCellData(0, 0)?.s?.bold).toBe(true);
        expect(store.getCellData(0, 0)?.s?.bg).toBe("blue");
      },
    );

    expectUndoRedo(
      store,
      () =>
        store.clearRange(
          { start: { row: 0, col: 0 }, end: { row: 0, col: 1 } },
          { clearStyles: true },
        ),
      () => {
        expect(store.getCellData(0, 0)).toBeUndefined();
        expect(store.getCellData(0, 1)).toBeUndefined();
      },
    );
  });

  it("updates styles and adjusts decimals with undo/redo", () => {
    const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 4, colCount: 4 }));
    store.setCellRaw(0, 0, "12.34");
    store.setCellRaw(0, 1, "0.5");
    store.updateRangeStyle(
      () => ({ format: { type: "percent" } }),
      { start: { row: 0, col: 1 }, end: { row: 0, col: 1 } },
    );

    expectUndoRedo(
      store,
      () =>
        store.updateRangeStyle(
          (s) => ({ ...(s ?? {}), italic: true, align: "right" }),
          { start: { row: 0, col: 0 }, end: { row: 0, col: 1 } },
        ),
      () => {
        expect(store.getCellData(0, 0)?.s?.italic).toBe(true);
        expect(store.getCellData(0, 1)?.s?.align).toBe("right");
      },
    );

    expectUndoRedo(
      store,
      () =>
        store.adjustRangeDecimals(1, 2, {
          start: { row: 0, col: 0 },
          end: { row: 0, col: 1 },
        }),
      () => {
        expect(store.getCellData(0, 0)?.s?.format?.decimals).toBe(3);
        expect(store.getCellData(0, 1)?.s?.format?.decimals).toBe(2);
      },
    );
  });

  it("applies every border preset and clears cleanly with undo/redo", () => {
    const range = { start: { row: 0, col: 0 }, end: { row: 1, col: 1 } };
    const presets: BorderPreset[] = [
      "all",
      "inner",
      "horizontal",
      "vertical",
      "outer",
      "left",
      "top",
      "right",
      "bottom",
      "clear",
    ];

    for (const preset of presets) {
      const store = new WorkbookStore(createEmptyWorkbook({ rowCount: 4, colCount: 4 }));
      if (preset === "clear") {
        store.applyRangeBorders("all", "thin", "red", range);
      }
      expectUndoRedo(
        store,
        () => store.applyRangeBorders(preset, "dashed", "#123456", range),
        () => {
          const tl = store.getCellData(0, 0)?.s?.borders;
          const tr = store.getCellData(0, 1)?.s?.borders;
          const bl = store.getCellData(1, 0)?.s?.borders;
          const br = store.getCellData(1, 1)?.s?.borders;
          if (preset === "clear") {
            expect(tl).toBeUndefined();
            expect(br).toBeUndefined();
          } else if (preset === "all") {
            expect(tl?.top?.style).toBe("dashed");
            expect(tl?.bottom?.color).toBe("#123456");
            expect(br?.right?.style).toBe("dashed");
          } else if (preset === "inner") {
            expect(tl?.top).toBeUndefined();
            expect(tl?.right?.style).toBe("dashed");
            expect(tl?.bottom?.style).toBe("dashed");
          } else if (preset === "horizontal") {
            expect(tl?.bottom?.style).toBe("dashed");
            expect(tl?.right).toBeUndefined();
            expect(bl?.top?.style).toBe("dashed");
          } else if (preset === "vertical") {
            expect(tl?.right?.style).toBe("dashed");
            expect(tl?.bottom).toBeUndefined();
            expect(tr?.left?.style).toBe("dashed");
          } else if (preset === "outer") {
            expect(tl?.top?.style).toBe("dashed");
            expect(tl?.right).toBeUndefined();
            expect(br?.bottom?.style).toBe("dashed");
          } else if (preset === "left") {
            expect(tl?.left?.style).toBe("dashed");
            expect(tr?.left).toBeUndefined();
          } else if (preset === "top") {
            expect(tl?.top?.style).toBe("dashed");
            expect(bl?.top).toBeUndefined();
          } else if (preset === "right") {
            expect(tr?.right?.style).toBe("dashed");
            expect(tl?.right).toBeUndefined();
          } else if (preset === "bottom") {
            expect(bl?.bottom?.style).toBe("dashed");
            expect(tl?.bottom).toBeUndefined();
          }
        },
      );
    }
  });
});
