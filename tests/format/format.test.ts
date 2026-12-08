import { describe, expect, it } from "vitest";
import {
  formatCellValue,
  resolveEffectiveAlign,
} from "../../src/format/formatter";
import { parseCellInput } from "../../src/format/parser";
import { makeCellError } from "../../src/model/types";

describe("cell value formatting", () => {
  it("formats numbers, currencies, percentages, dates, and errors cleanly", () => {
    expect(
      formatCellValue(1234.5, { type: "currency", currency: "USD", decimals: 2 }, { locale: "en-US" }),
    ).toBe("$1,234.50");

    expect(
      formatCellValue(0.155, { type: "percent", decimals: 1 }, { locale: "en-US" }),
    ).toBe("15.5%");

    expect(
      formatCellValue(1000, { type: "number", decimals: 2, thousands: false }, { locale: "en-US" }),
    ).toBe("1000.00");

    expect(
      formatCellValue("2026-12-08", { type: "date" }, { locale: "en-US" }),
    ).toBe("Dec 8, 2026");

    expect(formatCellValue(-0, { type: "number", decimals: 2 }, { locale: "en-US" })).toBe("0.00");
    expect(formatCellValue(makeCellError("#DIV/0!"))).toBe("#DIV/0!");
    expect(formatCellValue(null)).toBe("");

    expect(
      formatCellValue(
        1234.5,
        { type: "currency", currency: "GP" },
        {
          customCurrencies: [
            {
              code: "GP",
              symbol: "gp",
              name: "Gold",
              decimals: 0,
              position: "suffix",
              space: true,
              decimalSep: ",",
              thousandsSep: ".",
            },
          ],
        },
      ),
    ).toBe("1.235 gp");
  });

  it("infers sensible alignment when none is explicitly set", () => {
    expect(resolveEffectiveAlign(42)).toBe("right");
    expect(resolveEffectiveAlign(true)).toBe("center");
    expect(resolveEffectiveAlign("Groceries")).toBe("left");
    expect(resolveEffectiveAlign("Total", { align: "right" })).toBe("right");
    expect(resolveEffectiveAlign("Total", undefined, { align: "center" })).toBe("center");
  });
});

describe("smart cell input parser", () => {
  it("parses formulas, escaped text, numbers, currencies, percentages, and dates", () => {
    expect(parseCellInput("=SUM(A1:A5)")).toEqual({ f: "=SUM(A1:A5)" });
    expect(parseCellInput("'=not-a-formula")).toEqual({ v: "=not-a-formula" });
    expect(parseCellInput("00123")).toEqual({ v: "00123" });
    expect(parseCellInput("1,234.50")).toEqual({ v: 1234.5 });
    expect(parseCellInput("15%")).toEqual({
      v: 0.15,
      inferredFormat: { type: "percent", decimals: 0 },
    });
    expect(parseCellInput("$42.50")).toEqual({
      v: 42.5,
      inferredFormat: { type: "currency", currency: "USD", decimals: 2 },
    });
    expect(parseCellInput("-R$ 1.250,75")).toEqual({
      v: -1250.75,
      inferredFormat: { type: "currency", currency: "BRL", decimals: 2 },
    });
    expect(parseCellInput("2026-12-08")).toEqual({
      v: "2026-12-08",
      inferredFormat: { type: "date" },
    });
    expect(parseCellInput("true")).toEqual({ v: true });
    expect(parseCellInput("   ")).toEqual({});
  });
});
