import { describe, expect, it } from "vitest";
import { FormulaEngine } from "../src/formula/graph";
import { isCellError } from "../src/model/types";
import {
  createExpenseTrackerWorkbook,
  createMonthlyBudgetWorkbook,
} from "../src/model/templates";

describe("starter templates", () => {
  it("expense tracker template evaluates all cross-sheet formulas without errors", () => {
    const wb = createExpenseTrackerWorkbook("USD", 2);
    const engine = new FormulaEngine();
    engine.rebuild(wb);

    const summary = wb.sheets[1]!;
    expect(engine.getValue(summary, 1, 1)).toBeCloseTo(1200, 2);
    expect(engine.getValue(summary, 2, 1)).toBeCloseTo(86.4, 2);
    expect(engine.getValue(summary, 6, 1)).toBeCloseTo(1391.39, 2);
    expect(engine.getValue(summary, 6, 2)).toBeCloseTo(1, 6);

    for (const s of wb.sheets) {
      for (let r = 0; r < 10; r++) {
        for (let c = 0; c < 5; c++) {
          expect(isCellError(engine.getValue(s, r, c))).toBe(false);
        }
      }
    }
  });

  it("monthly budget template evaluates totals and percentages cleanly", () => {
    const wb = createMonthlyBudgetWorkbook("USD", 2);
    const engine = new FormulaEngine();
    engine.rebuild(wb);

    const budget = wb.sheets[0]!;
    expect(engine.getValue(budget, 6, 1)).toBe(2380);
    expect(engine.getValue(budget, 6, 2)).toBe(2170);
    expect(engine.getValue(budget, 6, 3)).toBe(210);
  });
});
