import { describe, expect, it } from "vitest";
import {
  addressToCoord,
  colIndexToLabel,
  compareAddresses,
  coordToAddress,
  formatRangeAddress,
  isCoordInRange,
  labelToColIndex,
  parseRangeAddress,
} from "../../src/model/address";
import {
  createEmptyWorkbook,
  getCell,
  getSheetUsedBounds,
  serializeWorkbook,
  setCell,
  setColumnMeta,
} from "../../src/model/document";
import {
  convertLegacyFortuneSheet,
  parseWorkbookJson,
} from "../../src/model/schema";

describe("address codec", () => {
  it("converts column indices across alphabet boundaries", () => {
    expect(colIndexToLabel(0)).toBe("A");
    expect(colIndexToLabel(25)).toBe("Z");
    expect(colIndexToLabel(26)).toBe("AA");
    expect(colIndexToLabel(51)).toBe("AZ");
    expect(colIndexToLabel(52)).toBe("BA");
    expect(colIndexToLabel(701)).toBe("ZZ");
    expect(colIndexToLabel(702)).toBe("AAA");

    for (const idx of [0, 1, 25, 26, 27, 51, 52, 255, 701, 702, 999]) {
      expect(labelToColIndex(colIndexToLabel(idx))).toBe(idx);
    }
  });

  it("parses and formats A1 addresses and ranges", () => {
    expect(addressToCoord("A1")).toEqual({ row: 0, col: 0 });
    expect(addressToCoord("$C$12")).toEqual({ row: 11, col: 2 });
    expect(addressToCoord("aa100")).toEqual({ row: 99, col: 26 });
    expect(addressToCoord("A0")).toBeNull();
    expect(addressToCoord("123")).toBeNull();
    expect(coordToAddress(11, 2)).toBe("C12");

    const range = parseRangeAddress("C10:A2");
    expect(range).toEqual({
      start: { row: 1, col: 0 },
      end: { row: 9, col: 2 },
    });
    expect(formatRangeAddress(range!)).toBe("A2:C10");
    expect(isCoordInRange({ row: 5, col: 1 }, range!)).toBe(true);
    expect(isCoordInRange({ row: 0, col: 1 }, range!)).toBe(false);
  });

  it("sorts addresses in row-major order", () => {
    const sorted = ["B2", "A10", "A2", "AA1", "B1"].sort(compareAddresses);
    expect(sorted).toEqual(["B1", "AA1", "A2", "B2", "A10"]);
  });
});

describe("document model and schema validation", () => {
  it("serializes deterministically and round-trips cleanly", () => {
    const wb = createEmptyWorkbook({ sheetName: "Expenses", frozenRows: 1 });
    const sheet = wb.sheets[0]!;
    setColumnMeta(sheet, 2, {
      width: 140,
      align: "right",
      format: { type: "currency", currency: "USD", decimals: 2 },
    });
    setCell(sheet, 1, 2, { v: 42.5 });
    setCell(sheet, 0, 0, { v: "Date", s: { bold: true } });
    setCell(sheet, 2, 2, { f: "=SUM(C2:C2)", s: { bold: true, bg: "green" } });

    const json = serializeWorkbook(wb);
    const parsed = parseWorkbookJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(serializeWorkbook(parsed.workbook)).toBe(json);
      expect(getCell(parsed.workbook.sheets[0]!, 2, 2)).toEqual({
        f: "=SUM(C2:C2)",
        s: { bold: true, bg: "green" },
      });
      expect(getSheetUsedBounds(parsed.workbook.sheets[0]!)).toEqual({
        maxRow: 2,
        maxCol: 2,
      });
    }
  });

  it("validates custom hex colors, font size, borders, and migrates legacy wrap boolean", () => {
    const legacyStyleJson = JSON.stringify({
      version: 1,
      sheets: [
        {
          id: "sh_1",
          name: "Styled",
          rowCount: 10,
          colCount: 5,
          cells: {
            A1: {
              v: "Title",
              s: {
                wrap: true,
                fontSize: 18,
                bg: "#1A2B3C",
                fg: "#FFFFFF",
                borders: {
                  bottom: { style: "medium", color: "blue" },
                  top: { style: "dashed", color: "#ff00aa" },
                },
              },
            },
          },
        },
      ],
    });
    const parsed = parseWorkbookJson(legacyStyleJson);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const cell = getCell(parsed.workbook.sheets[0]!, 0, 0);
      expect(cell?.s?.overflow).toBe("wrap");
      expect(cell?.s?.fontSize).toBe(18);
      expect(cell?.s?.bg).toBe("#1a2b3c");
      expect(cell?.s?.fg).toBe("#ffffff");
      expect(cell?.s?.borders?.bottom).toEqual({ style: "medium", color: "blue" });
      expect(cell?.s?.borders?.top).toEqual({ style: "dashed", color: "#ff00aa" });
    }
  });

  it("validates vertical alignment and sanitizes font family names", () => {
    const raw = JSON.stringify({
      version: 1,
      sheets: [
        {
          id: "sh_font",
          name: "Typography",
          rowCount: 5,
          colCount: 3,
          cells: {
            A1: { v: "Top", s: { vAlign: "top", fontFamily: "serif" } },
            A2: { v: "Bot", s: { vAlign: "bottom", fontFamily: "JetBrains Mono;color:red{}" } },
            A3: { v: "Bad", s: { vAlign: "diagonal", fontFamily: "   " } },
          },
        },
      ],
    });
    const parsed = parseWorkbookJson(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const sh = parsed.workbook.sheets[0]!;
      expect(getCell(sh, 0, 0)?.s).toEqual({ vAlign: "top", fontFamily: "serif" });
      expect(getCell(sh, 1, 0)?.s).toEqual({ vAlign: "bottom", fontFamily: "JetBrains Monocolor:red" });
      expect(getCell(sh, 2, 0)?.s).toBeUndefined();
    }
  });

  it("prunes cleared cells so sparse storage stays clean", () => {
    const wb = createEmptyWorkbook();
    const sheet = wb.sheets[0]!;
    setCell(sheet, 0, 0, { v: "Hello" });
    expect(Object.keys(sheet.cells)).toEqual(["A1"]);
    setCell(sheet, 0, 0, { v: "" });
    expect(Object.keys(sheet.cells)).toEqual([]);
  });

  it("treats empty file as fresh workbook but rejects malformed JSON", () => {
    const empty = parseWorkbookJson("   \n");
    expect(empty.ok).toBe(true);

    const broken = parseWorkbookJson("{ not valid json");
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.kind).toBe("syntax");

    const badVersion = parseWorkbookJson(JSON.stringify({ version: 99, sheets: [] }));
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.kind).toBe("schema");
  });

  it("detects and converts legacy FortuneSheet .sheet arrays", () => {
    const legacy = [
      {
        name: "Budget",
        plugin: "divams_spreadsheets_for_obsidian",
        config: { columnlen: { "0": 180 } },
        celldata: [
          { r: 0, c: 0, v: { v: "Item", bl: 1, ht: 1 } },
          { r: 1, c: 0, v: { v: "Rent" } },
          { r: 1, c: 1, v: { v: 1200 } },
          { r: 2, c: 1, v: { f: "=SUM(B2:B2)", bl: 1, ht: 2 } },
        ],
      },
    ];

    const res = parseWorkbookJson(JSON.stringify(legacy));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("legacy-fortunesheet");
      const converted = convertLegacyFortuneSheet(res.raw);
      expect(converted.sheets[0]?.name).toBe("Budget");
      expect(converted.sheets[0]?.columns?.["0"]?.width).toBe(180);
      expect(getCell(converted.sheets[0]!, 0, 0)).toEqual({
        v: "Item",
        s: { bold: true, align: "left" },
      });
      expect(getCell(converted.sheets[0]!, 2, 1)).toEqual({
        f: "=SUM(B2:B2)",
        s: { bold: true, align: "right" },
      });
    }
  });
});
