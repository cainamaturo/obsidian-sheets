import { describe, expect, it } from "vitest";
import { parseCellInput } from "../../src/format/parser";
import { FormulaEngine } from "../../src/formula/graph";
import { extractFormulaReferences } from "../../src/formula/refs";
import {
  canonicalizeFormula,
  localizeFormula,
} from "../../src/i18n/formulaAliases";
import {
  getLocaleFallbackChain,
  setActiveLocale,
  setCustomLocaleOverrides,
  SUPPORTED_LOCALES,
  t,
} from "../../src/i18n/index";
import { getLocaleMeta } from "../../src/i18n/localeMeta";
import { createEmptyWorkbook, setCell } from "../../src/model/document";

describe("i18n and locale support", () => {
  it("registers all 73 Obsidian locales and resolves fallback chains", () => {
    expect(SUPPORTED_LOCALES.length).toBe(73);
    expect(getLocaleFallbackChain("pt-BR")).toEqual(["pt-br", "pt", "en"]);
    expect(getLocaleFallbackChain("nn")).toEqual(["nn", "no", "en"]);
    expect(getLocaleFallbackChain("nan-TW")).toEqual(["nan-tw", "zh-tw", "zh", "en"]);
    expect(getLocaleFallbackChain("zh-CN")).toEqual(["zh-cn", "zh", "en"]);
  });

  it("translates strings, interpolates placeholders, and respects overrides", () => {
    setActiveLocale("en");
    setCustomLocaleOverrides(null);
    expect(t("cmd.new")).toBe("Create new spreadsheet");
    expect(t("fmt.curr", { code: "USD" })).toBe("Currency (USD)");

    expect(t("cmd.new", undefined, "pt-BR")).toBe("Criar nova planilha");
    expect(t("tb.fg", undefined, "en-GB")).toBe("Text colour");
    expect(t("cmd.new", undefined, "ja")).toBe("新しいスプレッドシートを作成");
    expect(t("cmd.new", undefined, "nn")).toBe("Opprett nytt regneark");
    expect(t("cmd.new", undefined, "sw")).toBe("Create new spreadsheet");

    setCustomLocaleOverrides({ "cmd.new": "Custom sheet label" });
    expect(t("cmd.new")).toBe("Custom sheet label");
    setCustomLocaleOverrides(null);
  });

  it("resolves locale metadata for currencies, decimals, and delimiters", () => {
    expect(getLocaleMeta("pt-BR")).toMatchObject({
      currency: "BRL",
      decimals: 2,
      csvDelimiter: ";",
      decimalSep: ",",
      argSep: ";",
    });
    expect(getLocaleMeta("en-GB")).toMatchObject({
      currency: "GBP",
      csvDelimiter: ",",
      decimalSep: ".",
    });
    expect(getLocaleMeta("ja")).toMatchObject({
      currency: "JPY",
      decimals: 0,
    });
    expect(getLocaleMeta("de")).toMatchObject({
      currency: "EUR",
      csvDelimiter: ";",
      decimalSep: ",",
    });
  });

  it("round-trips localized formulas while keeping strings untouched", () => {
    const canonical = '=IF(A1>0, AVERAGE(B1:B5), "SUM(A1)")';
    const ptLocal = localizeFormula(canonical, "pt-BR");
    expect(ptLocal).toBe('=SE(A1>0; MÉDIA(B1:B5); "SUM(A1)")');
    expect(canonicalizeFormula(ptLocal, "pt-BR")).toBe(canonical);

    // Accent-free Portuguese input still canonicalizes
    expect(canonicalizeFormula("=MEDIA(B1:B5) + SOMA(C1; C2)", "pt-BR")).toBe(
      "=AVERAGE(B1:B5) + SUM(C1, C2)",
    );

    // English input remains valid even when localizedFormulas is on
    expect(canonicalizeFormula("=SUM(A1:A5)", "pt-BR")).toBe("=SUM(A1:A5)");

    // German, Spanish, French, Russian
    expect(localizeFormula("=IF(A1>0, SUM(B1:B3), 0)", "de")).toBe(
      "=WENN(A1>0; SUMME(B1:B3); 0)",
    );
    expect(canonicalizeFormula("=WENN(A1>0; SUMME(B1:B3); 0)", "de")).toBe(
      "=IF(A1>0, SUM(B1:B3), 0)",
    );
    expect(canonicalizeFormula("=SOMME(A1:A3)", "fr")).toBe("=SUM(A1:A3)");
    expect(canonicalizeFormula("=СУММ(A1:A3)", "ru")).toBe("=SUM(A1:A3)");
  });

  it("evaluates semicolon argument separators and highlights refs in localized formulas", () => {
    const wb = createEmptyWorkbook({ rowCount: 5, colCount: 3 });
    const sheet = wb.sheets[0]!;
    setCell(sheet, 0, 0, { v: 10 });
    setCell(sheet, 1, 0, { v: 20 });
    setCell(sheet, 2, 0, { f: "=IF(A1>5; SUM(A1; A2); 0)" });

    const engine = new FormulaEngine();
    engine.rebuild(wb);
    expect(engine.getValue(sheet, 2, 0)).toBe(30);

    const refs = extractFormulaReferences("=MÉDIA(A1:A5; B2)");
    expect(refs).toHaveLength(2);
    expect(refs[0]!.range).toEqual({
      start: { row: 0, col: 0 },
      end: { row: 4, col: 0 },
    });
    expect(refs[1]!.range).toEqual({
      start: { row: 1, col: 1 },
      end: { row: 1, col: 1 },
    });
  });

  it("parses decimal-comma numbers and percentages in comma locales", () => {
    expect(parseCellInput("84,50", { decimalSep: "," }).v).toBe(84.5);
    expect(parseCellInput("1.234,56", { decimalSep: "," }).v).toBe(1234.56);
    expect(parseCellInput("-0,75", { decimalSep: "," }).v).toBe(-0.75);
    expect(parseCellInput("15,5%", { decimalSep: "," })).toMatchObject({
      v: 0.155,
      inferredFormat: { type: "percent", decimals: 1 },
    });
    // Standard dot-decimal still parses cleanly
    expect(parseCellInput("84.50", { decimalSep: "," }).v).toBe(84.5);
  });
});
