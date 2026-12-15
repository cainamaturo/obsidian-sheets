import { describe, expect, it } from "vitest";
import {
  createEmptySheet,
  serializeWorkbook,
  setCell,
  setColumnMeta,
  setRowMeta,
} from "../../src/model/document";
import { parseWorkbookJson } from "../../src/model/schema";
import type { WorkbookData } from "../../src/model/types";

describe("workbook serialization roundtrip", () => {
  it("preserves all sheets, styles, formats, borders, merges, freezes, metadata, and formulas identically", () => {
    const budget = createEmptySheet("Budget 2026", {
      rowCount: 12,
      colCount: 6,
      frozenRows: 1,
    });
    budget.frozenCols = 1;
    budget.merges = ["B1:C1", "A10:B11"];

    setColumnMeta(budget, 0, { width: 180, align: "left" });
    setColumnMeta(budget, 1, {
      width: 130,
      align: "right",
      format: { type: "currency", currency: "BRL", decimals: 2, thousands: true },
    });
    setColumnMeta(budget, 2, {
      width: 90,
      format: { type: "percent", decimals: 1 },
    });
    setRowMeta(budget, 0, { height: 40 });
    setRowMeta(budget, 2, { height: 28 });

    setCell(budget, 0, 0, {
      v: "Category",
      s: {
        bold: true,
        italic: true,
        strike: true,
        fontFamily: "Inter",
        fontSize: 14,
        align: "center",
        vAlign: "middle",
        overflow: "wrap",
        fg: "#112233",
        bg: "blue",
        borders: {
          top: { style: "medium", color: "purple" },
          bottom: { style: "double", color: "#445566" },
        },
      },
    });
    setCell(budget, 0, 1, { v: "Monthly", s: { bold: true } });
    setCell(budget, 1, 0, { v: "Rent" });
    setCell(budget, 1, 1, { v: 2500 });
    setCell(budget, 1, 2, {
      v: 0.35,
      s: { format: { type: "percent", decimals: 2 } },
    });
    setCell(budget, 2, 0, {
      v: "2026-12-15",
      s: { format: { type: "date" } },
    });
    setCell(budget, 2, 1, {
      f: "=B2*1.1",
      s: {
        code: true,
        format: { type: "number", decimals: 3, thousands: true },
      },
    });

    const summary = createEmptySheet("Summary", { rowCount: 5, colCount: 3 });
    setCell(summary, 0, 0, { v: "Annualized" });
    setCell(summary, 0, 1, { f: "='Budget 2026'!B2*12" });
    setCell(summary, 1, 0, { v: true });

    const wb: WorkbookData = {
      version: 1,
      activeSheet: summary.id,
      sheets: [budget, summary],
    };

    const s1 = serializeWorkbook(wb);
    const parsed = parseWorkbookJson(s1);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const s2 = serializeWorkbook(parsed.workbook);
    expect(s2).toBe(s1);
  });
});
