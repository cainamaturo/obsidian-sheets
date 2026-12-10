import {
  addressToCoord,
  compareAddresses,
  coordToAddress,
  MAX_COLS,
  MAX_ROWS,
} from "./address";
import { parseSheetMerges, serializeSheetMerges } from "./merges";
import {
  BORDER_STYLES,
  CELL_VALIGNS,
  isValidColorValue,
  TEXT_OVERFLOW_MODES,
  type BorderEdge,
  type CellBorders,
  type CellData,
  type CellFormat,
  type CellStyle,
  type ColumnMeta,
  type RowMeta,
  type SheetData,
  type WorkbookData,
} from "./types";

export const DEFAULT_ROW_COUNT = 10;
export const DEFAULT_COL_COUNT = 5;
export const DEFAULT_COL_WIDTH = 120;
export const DEFAULT_ROW_HEIGHT = 30;

export function generateSheetId(): string {
  const hex = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
  return `sh_${hex}`;
}

export function createEmptySheet(
  name = "Sheet 1",
  opts?: {
    id?: string;
    rowCount?: number;
    colCount?: number;
    frozenRows?: number;
    frozenCols?: number;
  },
): SheetData {
  const rowCount = clampInt(opts?.rowCount ?? DEFAULT_ROW_COUNT, 1, MAX_ROWS);
  const colCount = clampInt(opts?.colCount ?? DEFAULT_COL_COUNT, 1, MAX_COLS);
  const sheet: SheetData = {
    id: opts?.id ?? generateSheetId(),
    name: name.trim() || "Sheet 1",
    rowCount,
    colCount,
    cells: {},
  };
  if (opts?.frozenRows && opts.frozenRows > 0) {
    sheet.frozenRows = Math.min(opts.frozenRows, rowCount - 1);
  }
  if (opts?.frozenCols && opts.frozenCols > 0) {
    sheet.frozenCols = Math.min(opts.frozenCols, colCount - 1);
  }
  return sheet;
}

export function createEmptyWorkbook(opts?: {
  sheetName?: string;
  rowCount?: number;
  colCount?: number;
  frozenRows?: number;
}): WorkbookData {
  const sheet = createEmptySheet(opts?.sheetName ?? "Sheet 1", {
    rowCount: opts?.rowCount,
    colCount: opts?.colCount,
    frozenRows: opts?.frozenRows,
  });
  return {
    version: 1,
    activeSheet: sheet.id,
    sheets: [sheet],
  };
}

export function cloneWorkbook(wb: WorkbookData): WorkbookData {
  return structuredClone(wb);
}

export function getSheetById(
  wb: WorkbookData,
  id?: string,
): SheetData | undefined {
  if (!id) return undefined;
  return wb.sheets.find((s) => s.id === id);
}

export function getSheetByName(
  wb: WorkbookData,
  name: string,
): SheetData | undefined {
  const target = name.trim().toLowerCase();
  return wb.sheets.find((s) => s.name.trim().toLowerCase() === target);
}

export function getActiveSheet(wb: WorkbookData): SheetData {
  const found = getSheetById(wb, wb.activeSheet) ?? wb.sheets[0];
  if (found) return found;
  const fallback = createEmptySheet("Sheet 1");
  wb.sheets.push(fallback);
  wb.activeSheet = fallback.id;
  return fallback;
}

export function uniqueSheetName(wb: WorkbookData, baseName: string): string {
  const clean = baseName.trim() || "Sheet";
  const existing = new Set(wb.sheets.map((s) => s.name.toLowerCase()));
  if (!existing.has(clean.toLowerCase())) return clean;
  let suffix = 2;
  while (existing.has(`${clean} ${suffix}`.toLowerCase())) {
    suffix++;
  }
  return `${clean} ${suffix}`;
}

export function cleanCellFormat(
  format: CellFormat | undefined,
): CellFormat | undefined {
  if (!format) return undefined;
  const out: CellFormat = { type: format.type };
  if (format.currency) out.currency = format.currency;
  if (typeof format.decimals === "number" && Number.isInteger(format.decimals)) {
    out.decimals = clampInt(format.decimals, 0, 10);
  }
  if (typeof format.thousands === "boolean") {
    out.thousands = format.thousands;
  }
  if (
    out.type === "auto" &&
    out.currency === undefined &&
    out.decimals === undefined &&
    out.thousands === undefined
  ) {
    return undefined;
  }
  return out;
}

function cleanBorderEdge(edge: BorderEdge | undefined): BorderEdge | undefined {
  if (!edge) return undefined;
  if (!(BORDER_STYLES as readonly string[]).includes(edge.style)) {
    return undefined;
  }
  const out: BorderEdge = { style: edge.style };
  if (edge.color && isValidColorValue(edge.color)) {
    out.color = edge.color.startsWith("#") ? (edge.color.toLowerCase() as `#${string}`) : edge.color;
  }
  return out;
}

export function cleanCellBorders(
  borders: CellBorders | undefined,
): CellBorders | undefined {
  if (!borders) return undefined;
  const out: CellBorders = {};
  const top = cleanBorderEdge(borders.top);
  const right = cleanBorderEdge(borders.right);
  const bottom = cleanBorderEdge(borders.bottom);
  const left = cleanBorderEdge(borders.left);
  if (top) out.top = top;
  if (right) out.right = right;
  if (bottom) out.bottom = bottom;
  if (left) out.left = left;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function cleanCellStyle(
  style: CellStyle | undefined,
): CellStyle | undefined {
  if (!style) return undefined;
  const out: CellStyle = {};
  if (style.bold) out.bold = true;
  if (style.italic) out.italic = true;
  if (style.strike) out.strike = true;
  if (style.code) out.code = true;
  // Font family selection deferred — re-enable with sanitizeFontFamily(style.fontFamily) if desired.
  // const font = sanitizeFontFamily(style.fontFamily);
  // if (font) out.fontFamily = font;
  if (
    typeof style.fontSize === "number" &&
    Number.isFinite(style.fontSize) &&
    style.fontSize >= 8 &&
    style.fontSize <= 48
  ) {
    out.fontSize = Math.round(style.fontSize);
  }
  if (style.align) out.align = style.align;
  if (
    style.vAlign &&
    (CELL_VALIGNS as readonly string[]).includes(style.vAlign)
  ) {
    out.vAlign = style.vAlign;
  }
  if (
    style.overflow &&
    (TEXT_OVERFLOW_MODES as readonly string[]).includes(style.overflow)
  ) {
    out.overflow = style.overflow;
  } else if (style.wrap) {
    out.overflow = "wrap";
  }
  if (style.bg && isValidColorValue(style.bg)) {
    out.bg = style.bg.startsWith("#") ? (style.bg.toLowerCase() as `#${string}`) : style.bg;
  }
  if (style.fg && isValidColorValue(style.fg)) {
    out.fg = style.fg.startsWith("#") ? (style.fg.toLowerCase() as `#${string}`) : style.fg;
  }
  const borders = cleanCellBorders(style.borders);
  if (borders) out.borders = borders;
  const fmt = cleanCellFormat(style.format);
  if (fmt) out.format = fmt;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function cleanCellData(cell: CellData | undefined): CellData | undefined {
  if (!cell) return undefined;
  const out: CellData = {};
  if (typeof cell.f === "string" && cell.f.trim().startsWith("=")) {
    out.f = cell.f.trim();
  } else if (cell.v !== undefined && cell.v !== "") {
    out.v = cell.v;
  }
  const s = cleanCellStyle(cell.s);
  if (s) out.s = s;
  return out.f !== undefined || out.v !== undefined || out.s !== undefined
    ? out
    : undefined;
}

export function isCellEmpty(cell: CellData | undefined): boolean {
  return cleanCellData(cell) === undefined;
}

export function getCell(
  sheet: SheetData,
  row: number,
  col: number,
): CellData | undefined {
  if (row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS) return undefined;
  return sheet.cells[coordToAddress(row, col)];
}

export function setCell(
  sheet: SheetData,
  row: number,
  col: number,
  data: CellData | undefined,
): void {
  const addr = coordToAddress(row, col);
  const cleaned = cleanCellData(data);
  if (!cleaned) {
    delete sheet.cells[addr];
    return;
  }
  if (row >= sheet.rowCount) {
    sheet.rowCount = Math.min(MAX_ROWS, row + 1);
  }
  if (col >= sheet.colCount) {
    sheet.colCount = Math.min(MAX_COLS, col + 1);
  }
  sheet.cells[addr] = cleaned;
}

export function getColumnMeta(
  sheet: SheetData,
  col: number,
): ColumnMeta | undefined {
  return sheet.columns?.[String(col)];
}

export function setColumnMeta(
  sheet: SheetData,
  col: number,
  meta: ColumnMeta | undefined,
): void {
  const key = String(col);
  if (!meta) {
    if (sheet.columns) {
      delete sheet.columns[key];
      if (Object.keys(sheet.columns).length === 0) {
        delete sheet.columns;
      }
    }
    return;
  }
  const clean: ColumnMeta = {};
  if (typeof meta.width === "number" && Number.isFinite(meta.width)) {
    clean.width = Math.round(clampNumber(meta.width, 40, 800));
  }
  if (meta.align) clean.align = meta.align;
  const fmt = cleanCellFormat(meta.format);
  if (fmt) clean.format = fmt;
  if (meta.hidden) clean.hidden = true;

  if (Object.keys(clean).length === 0) {
    setColumnMeta(sheet, col, undefined);
    return;
  }
  sheet.columns ??= {};
  sheet.columns[key] = clean;
}

export function getRowMeta(sheet: SheetData, row: number): RowMeta | undefined {
  return sheet.rows?.[String(row)];
}

export function setRowMeta(
  sheet: SheetData,
  row: number,
  meta: RowMeta | undefined,
): void {
  const key = String(row);
  if (!meta) {
    if (sheet.rows) {
      delete sheet.rows[key];
      if (Object.keys(sheet.rows).length === 0) {
        delete sheet.rows;
      }
    }
    return;
  }
  const clean: RowMeta = {};
  if (typeof meta.height === "number" && Number.isFinite(meta.height)) {
    clean.height = Math.round(clampNumber(meta.height, 22, 400));
  }
  if (meta.hidden) clean.hidden = true;

  if (Object.keys(clean).length === 0) {
    setRowMeta(sheet, row, undefined);
    return;
  }
  sheet.rows ??= {};
  sheet.rows[key] = clean;
}

export function getSheetUsedBounds(sheet: SheetData): {
  maxRow: number;
  maxCol: number;
} {
  let maxRow = -1;
  let maxCol = -1;
  for (const addr of Object.keys(sheet.cells)) {
    const cell = sheet.cells[addr];
    if (!cell || (cell.v === undefined && cell.f === undefined && !cell.s)) {
      continue;
    }
    const coord = addressToCoord(addr);
    if (!coord) continue;
    if (coord.row > maxRow) maxRow = coord.row;
    if (coord.col > maxCol) maxCol = coord.col;
  }
  return { maxRow, maxCol };
}

/**
 * Highest row/col containing actual cell content (value or formula, ignoring style-only cells).
 */
export function getSheetContentBounds(sheet: SheetData): {
  maxRow: number;
  maxCol: number;
} {
  let maxRow = -1;
  let maxCol = -1;
  for (const addr of Object.keys(sheet.cells)) {
    const cell = sheet.cells[addr];
    if (!cell || ((cell.v === undefined || cell.v === "") && cell.f === undefined)) {
      continue;
    }
    const coord = addressToCoord(addr);
    if (!coord) continue;
    if (coord.row > maxRow) maxRow = coord.row;
    if (coord.col > maxCol) maxCol = coord.col;
  }
  return { maxRow, maxCol };
}

/**
 * Deterministic JSON serialization with sorted cell keys (row-major)
 * and sorted column/row metadata keys so Git diffs remain minimal.
 */
export function serializeWorkbook(wb: WorkbookData): string {
  const sheets = wb.sheets.map((sheet) => {
    const out: Record<string, unknown> = {
      id: sheet.id,
      name: sheet.name,
      rowCount: sheet.rowCount,
      colCount: sheet.colCount,
    };
    if (sheet.frozenRows && sheet.frozenRows > 0) {
      out.frozenRows = sheet.frozenRows;
    }
    if (sheet.frozenCols && sheet.frozenCols > 0) {
      out.frozenCols = sheet.frozenCols;
    }
    if (sheet.columns && Object.keys(sheet.columns).length > 0) {
      const sortedCols: Record<string, ColumnMeta> = {};
      for (const k of Object.keys(sheet.columns).sort(
        (a, b) => Number(a) - Number(b),
      )) {
        const meta = sheet.columns[k];
        if (meta) sortedCols[k] = meta;
      }
      out.columns = sortedCols;
    }
    if (sheet.rows && Object.keys(sheet.rows).length > 0) {
      const sortedRows: Record<string, RowMeta> = {};
      for (const k of Object.keys(sheet.rows).sort(
        (a, b) => Number(a) - Number(b),
      )) {
        const meta = sheet.rows[k];
        if (meta) sortedRows[k] = meta;
      }
      out.rows = sortedRows;
    }

    const sortedMerges = serializeSheetMerges(parseSheetMerges(sheet));
    if (sortedMerges) {
      out.merges = sortedMerges;
    }

    const sortedCells: Record<string, CellData> = {};
    for (const addr of Object.keys(sheet.cells).sort(compareAddresses)) {
      const cleaned = cleanCellData(sheet.cells[addr]);
      if (cleaned) sortedCells[addr] = cleaned;
    }
    out.cells = sortedCells;
    return out;
  });

  const payload: Record<string, unknown> = {
    version: 1,
  };
  if (wb.activeSheet && wb.sheets.some((s) => s.id === wb.activeSheet)) {
    payload.activeSheet = wb.activeSheet;
  } else if (wb.sheets[0]) {
    payload.activeSheet = wb.sheets[0].id;
  }
  payload.sheets = sheets;

  return JSON.stringify(payload, null, 2) + "\n";
}

function clampInt(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function clampNumber(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
