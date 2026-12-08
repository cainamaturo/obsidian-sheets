import {
  createEmptySheet,
  createEmptyWorkbook,
  setCell,
  setColumnMeta,
} from "./document";
import type { WorkbookData } from "./types";

export interface SheetTemplate {
  id: string;
  name: string;
  description: string;
  defaultFileName: string;
  build: (opts: {
    currency: string;
    decimals: number;
    rowCount: number;
    colCount: number;
    freezeFirstRow: boolean;
  }) => WorkbookData;
}

export function createExpenseTrackerWorkbook(
  currency = "USD",
  decimals = 2,
): WorkbookData {
  const expenses = createEmptySheet("Expenses", {
    rowCount: 100,
    colCount: 5,
    frozenRows: 1,
  });
  setColumnMeta(expenses, 0, { width: 120, format: { type: "date" } });
  setColumnMeta(expenses, 1, { width: 130 });
  setColumnMeta(expenses, 2, { width: 220 });
  setColumnMeta(expenses, 3, {
    width: 130,
    align: "right",
    format: { type: "currency", currency, decimals },
  });
  setColumnMeta(expenses, 4, { width: 180 });

  const headers = ["Date", "Category", "Description", "Amount", "Notes"];
  headers.forEach((h, c) =>
    setCell(expenses, 0, c, {
      v: h,
      s: { bold: true, align: c === 3 ? "right" : undefined },
    }),
  );

  const today = new Date().toISOString().slice(0, 10);
  const sampleRows: Array<[string, string, string, number, string]> = [
    [today, "Housing", "Monthly rent", 1200, ""],
    [today, "Food", "Weekly groceries", 86.4, ""],
    [today, "Transport", "Transit pass", 45, ""],
    [today, "Utilities", "Internet bill", 59.99, ""],
  ];
  sampleRows.forEach(([date, cat, desc, amt, notes], i) => {
    const r = i + 1;
    setCell(expenses, r, 0, { v: date });
    setCell(expenses, r, 1, { v: cat });
    setCell(expenses, r, 2, { v: desc });
    setCell(expenses, r, 3, { v: amt });
    if (notes) setCell(expenses, r, 4, { v: notes });
  });

  const summary = createEmptySheet("Summary", {
    rowCount: 30,
    colCount: 4,
    frozenRows: 1,
  });
  setColumnMeta(summary, 0, { width: 150 });
  setColumnMeta(summary, 1, {
    width: 140,
    align: "right",
    format: { type: "currency", currency, decimals },
  });
  setColumnMeta(summary, 2, {
    width: 110,
    align: "right",
    format: { type: "percent", decimals: 1 },
  });

  setCell(summary, 0, 0, { v: "Category", s: { bold: true } });
  setCell(summary, 0, 1, { v: "Total", s: { bold: true, align: "right" } });
  setCell(summary, 0, 2, { v: "Share", s: { bold: true, align: "right" } });

  const categories = ["Housing", "Food", "Transport", "Utilities", "Other"];
  categories.forEach((cat, i) => {
    const r = i + 1;
    setCell(summary, r, 0, { v: cat });
    setCell(summary, r, 1, {
      f: `=SUMIF(Expenses!B2:B, A${r + 1}, Expenses!D2:D)`,
    });
    setCell(summary, r, 2, { f: `=IFERROR(B${r + 1}/$B$7, 0)` });
  });

  setCell(summary, 6, 0, { v: "Grand total", s: { bold: true, bg: "green" } });
  setCell(summary, 6, 1, {
    f: "=SUM(B2:B6)",
    s: { bold: true, bg: "green" },
  });
  setCell(summary, 6, 2, {
    f: "=SUM(C2:C6)",
    s: { bold: true, bg: "green" },
  });

  return {
    version: 1,
    activeSheet: expenses.id,
    sheets: [expenses, summary],
  };
}

export function createMonthlyBudgetWorkbook(
  currency = "USD",
  decimals = 2,
): WorkbookData {
  const sheet = createEmptySheet("Budget", {
    rowCount: 40,
    colCount: 5,
    frozenRows: 1,
  });
  setColumnMeta(sheet, 0, { width: 170 });
  setColumnMeta(sheet, 1, {
    width: 130,
    align: "right",
    format: { type: "currency", currency, decimals },
  });
  setColumnMeta(sheet, 2, {
    width: 130,
    align: "right",
    format: { type: "currency", currency, decimals },
  });
  setColumnMeta(sheet, 3, {
    width: 130,
    align: "right",
    format: { type: "currency", currency, decimals },
  });
  setColumnMeta(sheet, 4, {
    width: 100,
    align: "right",
    format: { type: "percent", decimals: 0 },
  });

  ["Category", "Planned", "Actual", "Remaining", "Used"].forEach((h, c) =>
    setCell(sheet, 0, c, {
      v: h,
      s: { bold: true, align: c > 0 ? "right" : undefined },
    }),
  );

  const items: Array<[string, number, number]> = [
    ["Housing", 1200, 1200],
    ["Groceries", 450, 310],
    ["Transport", 150, 95],
    ["Subscriptions", 80, 65],
    ["Savings", 500, 500],
  ];
  items.forEach(([cat, planned, actual], i) => {
    const r = i + 1;
    setCell(sheet, r, 0, { v: cat });
    setCell(sheet, r, 1, { v: planned });
    setCell(sheet, r, 2, { v: actual });
    setCell(sheet, r, 3, { f: `=B${r + 1}-C${r + 1}` });
    setCell(sheet, r, 4, { f: `=IFERROR(C${r + 1}/B${r + 1}, 0)` });
  });

  setCell(sheet, 6, 0, { v: "Total", s: { bold: true, bg: "blue" } });
  setCell(sheet, 6, 1, { f: "=SUM(B2:B6)", s: { bold: true, bg: "blue" } });
  setCell(sheet, 6, 2, { f: "=SUM(C2:C6)", s: { bold: true, bg: "blue" } });
  setCell(sheet, 6, 3, { f: "=SUM(D2:D6)", s: { bold: true, bg: "blue" } });
  setCell(sheet, 6, 4, {
    f: "=IFERROR(C7/B7, 0)",
    s: { bold: true, bg: "blue" },
  });

  return {
    version: 1,
    activeSheet: sheet.id,
    sheets: [sheet],
  };
}

export const SHEET_TEMPLATES: SheetTemplate[] = [
  {
    id: "blank",
    name: "Blank spreadsheet",
    description: "Start with an empty grid.",
    defaultFileName: "Untitled",
    build: (opts) =>
      createEmptyWorkbook({
        sheetName: "Sheet 1",
        rowCount: opts.rowCount,
        colCount: opts.colCount,
        frozenRows: opts.freezeFirstRow ? 1 : 0,
      }),
  },
  {
    id: "expenses",
    name: "Expense tracker",
    description: "Log expenses with an automatic category summary tab.",
    defaultFileName: "Expenses",
    build: (opts) =>
      createExpenseTrackerWorkbook(opts.currency, opts.decimals),
  },
  {
    id: "budget",
    name: "Monthly budget",
    description: "Compare planned vs actual spending with remaining balances.",
    defaultFileName: "Monthly budget",
    build: (opts) => createMonthlyBudgetWorkbook(opts.currency, opts.decimals),
  },
];
