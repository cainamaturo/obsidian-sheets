import {
  addressToCoord,
  coordToAddress,
  MAX_COLS,
  MAX_ROWS,
  parseRangeAddress,
} from "./address";
import { serializeSheetMerges } from "./merges";
import {
  cleanCellData,
  cleanCellFormat,
  cleanCellStyle,
  createEmptySheet,
  createEmptyWorkbook,
  DEFAULT_COL_COUNT,
  DEFAULT_ROW_COUNT,
  generateSheetId,
  setCell,
  setColumnMeta,
} from "./document";
import {
  BORDER_STYLES,
  CELL_ALIGNS,
  CELL_VALIGNS,
  FORMAT_TYPES,
  isValidColorValue,
  TEXT_OVERFLOW_MODES,
  type BorderEdge,
  type BorderStyleKind,
  type CellAlign,
  type CellBorders,
  type CellData,
  type CellFormat,
  type CellStyle,
  type CellVAlign,
  type ColumnMeta,
  type FormatType,
  type RowMeta,
  type SheetData,
  type TextOverflowMode,
  type WorkbookData,
} from "./types";

export type ParseWorkbookResult =
  | { ok: true; workbook: WorkbookData }
  | {
      ok: false;
      kind: "syntax" | "schema" | "legacy-fortunesheet";
      message: string;
      raw?: unknown;
    };

const ALIGN_SET = new Set<string>(CELL_ALIGNS);
const VALIGN_SET = new Set<string>(CELL_VALIGNS);
const FORMAT_SET = new Set<string>(FORMAT_TYPES);
const OVERFLOW_SET = new Set<string>(TEXT_OVERFLOW_MODES);
const BORDER_STYLE_SET = new Set<string>(BORDER_STYLES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isLegacyFortuneSheet(data: unknown): boolean {
  if (!Array.isArray(data) || data.length === 0) return false;
  return data.some(
    (entry) =>
      isRecord(entry) &&
      (Array.isArray(entry.celldata) ||
        Array.isArray(entry.data) ||
        entry.plugin === "divams_spreadsheets_for_obsidian"),
  );
}

export function parseWorkbookJson(rawText: string): ParseWorkbookResult {
  const trimmed = rawText.trim();
  if (trimmed === "") {
    return { ok: true, workbook: createEmptyWorkbook() };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON syntax";
    return { ok: false, kind: "syntax", message };
  }

  if (isLegacyFortuneSheet(parsed)) {
    return {
      ok: false,
      kind: "legacy-fortunesheet",
      message:
        "This file uses the legacy FortuneSheet format. Convert a copy to open it in Sheets.",
      raw: parsed,
    };
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      kind: "schema",
      message: "Workbook root must be a JSON object.",
    };
  }

  if (parsed.version !== 1) {
    return {
      ok: false,
      kind: "schema",
      message: `Unsupported .sheet format version: ${String(parsed.version)}`,
    };
  }

  if (!Array.isArray(parsed.sheets) || parsed.sheets.length === 0) {
    return {
      ok: false,
      kind: "schema",
      message: "Workbook must contain a non-empty 'sheets' array.",
    };
  }

  const sheets: SheetData[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < parsed.sheets.length; i++) {
    const rawSheet: unknown = parsed.sheets[i];
    if (!isRecord(rawSheet)) {
      return {
        ok: false,
        kind: "schema",
        message: `Sheet at index ${i} must be an object.`,
      };
    }
    const validated = validateSheet(rawSheet, i, usedIds);
    if (!validated.ok) return validated;
    sheets.push(validated.sheet);
  }

  const requestedActive =
    typeof parsed.activeSheet === "string" ? parsed.activeSheet : undefined;
  const activeSheet =
    requestedActive && sheets.some((s) => s.id === requestedActive)
      ? requestedActive
      : sheets[0]?.id;

  return {
    ok: true,
    workbook: {
      version: 1,
      activeSheet,
      sheets,
    },
  };
}

function validateSheet(
  raw: Record<string, unknown>,
  index: number,
  usedIds: Set<string>,
): { ok: true; sheet: SheetData } | { ok: false; kind: "schema"; message: string } {
  let id =
    typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : generateSheetId();
  while (usedIds.has(id)) {
    id = generateSheetId();
  }
  usedIds.add(id);

  const name =
    typeof raw.name === "string" && raw.name.trim()
      ? raw.name.trim()
      : `Sheet ${index + 1}`;

  const rowCount =
    typeof raw.rowCount === "number" &&
    Number.isInteger(raw.rowCount) &&
    raw.rowCount >= 1 &&
    raw.rowCount <= MAX_ROWS
      ? raw.rowCount
      : DEFAULT_ROW_COUNT;

  const colCount =
    typeof raw.colCount === "number" &&
    Number.isInteger(raw.colCount) &&
    raw.colCount >= 1 &&
    raw.colCount <= MAX_COLS
      ? raw.colCount
      : DEFAULT_COL_COUNT;

  const sheet: SheetData = {
    id,
    name,
    rowCount,
    colCount,
    cells: {},
  };

  if (
    typeof raw.frozenRows === "number" &&
    Number.isInteger(raw.frozenRows) &&
    raw.frozenRows > 0
  ) {
    sheet.frozenRows = Math.min(raw.frozenRows, rowCount - 1);
  }

  if (
    typeof raw.frozenCols === "number" &&
    Number.isInteger(raw.frozenCols) &&
    raw.frozenCols > 0
  ) {
    sheet.frozenCols = Math.min(raw.frozenCols, colCount - 1);
  }

  if (isRecord(raw.columns)) {
    const columns: Record<string, ColumnMeta> = {};
    for (const [k, v] of Object.entries(raw.columns)) {
      if (!/^\d+$/.test(k) || !isRecord(v)) continue;
      const meta: ColumnMeta = {};
      if (typeof v.width === "number" && Number.isFinite(v.width)) {
        meta.width = Math.round(Math.max(40, Math.min(800, v.width)));
      }
      if (typeof v.align === "string" && ALIGN_SET.has(v.align)) {
        meta.align = v.align as CellAlign;
      }
      const fmt = parseFormat(v.format);
      if (fmt) meta.format = fmt;
      if (v.hidden === true) meta.hidden = true;
      if (Object.keys(meta).length > 0) {
        columns[k] = meta;
      }
    }
    if (Object.keys(columns).length > 0) {
      sheet.columns = columns;
    }
  }

  if (isRecord(raw.rows)) {
    const rows: Record<string, RowMeta> = {};
    for (const [k, v] of Object.entries(raw.rows)) {
      if (!/^\d+$/.test(k) || !isRecord(v)) continue;
      const meta: RowMeta = {};
      if (typeof v.height === "number" && Number.isFinite(v.height)) {
        meta.height = Math.round(Math.max(22, Math.min(400, v.height)));
      }
      if (v.hidden === true) meta.hidden = true;
      if (Object.keys(meta).length > 0) {
        rows[k] = meta;
      }
    }
    if (Object.keys(rows).length > 0) {
      sheet.rows = rows;
    }
  }

  if (raw.cells !== undefined) {
    if (!isRecord(raw.cells)) {
      return {
        ok: false,
        kind: "schema",
        message: `Sheet "${name}" cells field must be an object.`,
      };
    }
    for (const [addr, rawCell] of Object.entries(raw.cells)) {
      const coord = addressToCoord(addr);
      if (!coord || !isRecord(rawCell)) continue;
      const cell = parseCell(rawCell);
      if (!cell) continue;
      const canonical = coordToAddress(coord.row, coord.col);
      sheet.cells[canonical] = cell;
      if (coord.row >= sheet.rowCount) {
        sheet.rowCount = Math.min(MAX_ROWS, coord.row + 1);
      }
      if (coord.col >= sheet.colCount) {
        sheet.colCount = Math.min(MAX_COLS, coord.col + 1);
      }
    }
  }

  if (Array.isArray(raw.merges)) {
    const parsedMerges = [];
    for (const entry of raw.merges) {
      if (typeof entry !== "string") continue;
      const r = parseRangeAddress(entry);
      if (!r) continue;
      if (r.end.row >= sheet.rowCount || r.end.col >= sheet.colCount) continue;
      parsedMerges.push(r);
    }
    const cleanMerges = serializeSheetMerges(parsedMerges);
    if (cleanMerges) sheet.merges = cleanMerges;
  }

  return { ok: true, sheet };
}

function parseFormat(raw: unknown): CellFormat | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.type !== "string" || !FORMAT_SET.has(raw.type)) {
    return undefined;
  }
  const fmt: CellFormat = { type: raw.type as FormatType };
  if (typeof raw.currency === "string" && raw.currency.trim()) {
    fmt.currency = raw.currency.trim().toUpperCase().slice(0, 6);
  }
  if (typeof raw.decimals === "number" && Number.isInteger(raw.decimals)) {
    fmt.decimals = Math.max(0, Math.min(10, raw.decimals));
  }
  if (typeof raw.thousands === "boolean") {
    fmt.thousands = raw.thousands;
  }
  return cleanCellFormat(fmt);
}

function parseBorderEdge(raw: unknown): BorderEdge | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.style !== "string" || !BORDER_STYLE_SET.has(raw.style)) {
    return undefined;
  }
  const edge: BorderEdge = { style: raw.style as BorderStyleKind };
  if (isValidColorValue(raw.color)) {
    edge.color = raw.color;
  }
  return edge;
}

function parseBorders(raw: unknown): CellBorders | undefined {
  if (!isRecord(raw)) return undefined;
  const borders: CellBorders = {};
  const top = parseBorderEdge(raw.top);
  const right = parseBorderEdge(raw.right);
  const bottom = parseBorderEdge(raw.bottom);
  const left = parseBorderEdge(raw.left);
  if (top) borders.top = top;
  if (right) borders.right = right;
  if (bottom) borders.bottom = bottom;
  if (left) borders.left = left;
  return Object.keys(borders).length > 0 ? borders : undefined;
}

function parseStyle(raw: unknown): CellStyle | undefined {
  if (!isRecord(raw)) return undefined;
  const style: CellStyle = {};
  if (raw.bold === true) style.bold = true;
  if (raw.italic === true) style.italic = true;
  if (raw.strike === true) style.strike = true;
  if (raw.code === true) style.code = true;
  // Font family selection deferred — re-enable with sanitizeFontFamily(raw.fontFamily) if desired.
  // const font = sanitizeFontFamily(raw.fontFamily);
  // if (font) style.fontFamily = font;
  if (
    typeof raw.fontSize === "number" &&
    Number.isFinite(raw.fontSize) &&
    raw.fontSize >= 8 &&
    raw.fontSize <= 48
  ) {
    style.fontSize = Math.round(raw.fontSize);
  }
  if (typeof raw.align === "string" && ALIGN_SET.has(raw.align)) {
    style.align = raw.align as CellAlign;
  }
  if (typeof raw.vAlign === "string" && VALIGN_SET.has(raw.vAlign)) {
    style.vAlign = raw.vAlign as CellVAlign;
  }
  if (typeof raw.overflow === "string" && OVERFLOW_SET.has(raw.overflow)) {
    style.overflow = raw.overflow as TextOverflowMode;
  } else if (raw.wrap === true) {
    style.overflow = "wrap";
  }
  if (isValidColorValue(raw.bg)) {
    style.bg = raw.bg;
  }
  if (isValidColorValue(raw.fg)) {
    style.fg = raw.fg;
  }
  const borders = parseBorders(raw.borders);
  if (borders) style.borders = borders;
  const fmt = parseFormat(raw.format);
  if (fmt) style.format = fmt;
  return cleanCellStyle(style);
}

function parseCell(raw: Record<string, unknown>): CellData | undefined {
  const cell: CellData = {};
  if (typeof raw.f === "string" && raw.f.trim().startsWith("=")) {
    cell.f = raw.f.trim();
  } else if (
    typeof raw.v === "string" ||
    (typeof raw.v === "number" && Number.isFinite(raw.v)) ||
    typeof raw.v === "boolean"
  ) {
    cell.v = raw.v;
  }
  const style = parseStyle(raw.s);
  if (style) cell.s = style;
  return cleanCellData(cell);
}

/**
 * One-way best-effort importer for legacy FortuneSheet `.sheet` arrays
 * produced by the archived obsidian-spreadsheets plugin.
 */
export function convertLegacyFortuneSheet(raw: unknown): WorkbookData {
  if (!Array.isArray(raw) || raw.length === 0) {
    return createEmptyWorkbook();
  }

  const sheets: SheetData[] = [];

  for (let i = 0; i < raw.length; i++) {
    const entry: unknown = raw[i];
    if (!isRecord(entry)) continue;
    const name =
      typeof entry.name === "string" && entry.name.trim()
        ? entry.name.trim()
        : `Sheet ${i + 1}`;
    const sheet = createEmptySheet(name);

    if (isRecord(entry.config) && isRecord(entry.config.columnlen)) {
      for (const [colKey, width] of Object.entries(entry.config.columnlen)) {
        const colIdx = Number.parseInt(colKey, 10);
        if (Number.isInteger(colIdx) && colIdx >= 0 && typeof width === "number") {
          setColumnMeta(sheet, colIdx, { width });
        }
      }
    }

    if (Array.isArray(entry.celldata)) {
      for (const item of entry.celldata) {
        if (!isRecord(item)) continue;
        const r = item.r;
        const c = item.c;
        if (
          typeof r !== "number" ||
          typeof c !== "number" ||
          !Number.isInteger(r) ||
          !Number.isInteger(c) ||
          r < 0 ||
          c < 0 ||
          r >= MAX_ROWS ||
          c >= MAX_COLS
        ) {
          continue;
        }
        const cell = extractLegacyCell(item.v);
        if (cell) setCell(sheet, r, c, cell);
      }
    }

    sheets.push(sheet);
  }

  if (sheets.length === 0) {
    return createEmptyWorkbook();
  }

  return {
    version: 1,
    activeSheet: sheets[0]?.id,
    sheets,
  };
}

function extractLegacyCell(rawV: unknown): CellData | undefined {
  if (rawV === null || rawV === undefined) return undefined;
  if (typeof rawV === "string" || typeof rawV === "number" || typeof rawV === "boolean") {
    return cleanCellData({ v: rawV });
  }
  if (!isRecord(rawV)) return undefined;

  const cell: CellData = {};
  if (typeof rawV.f === "string" && rawV.f.trim().startsWith("=")) {
    cell.f = rawV.f.trim();
  } else if (
    typeof rawV.v === "number" &&
    Number.isFinite(rawV.v)
  ) {
    cell.v = rawV.v;
  } else if (typeof rawV.v === "boolean") {
    cell.v = rawV.v;
  } else if (typeof rawV.v === "string" && rawV.v !== "") {
    cell.v = rawV.v;
  } else if (typeof rawV.m === "string" && rawV.m !== "") {
    cell.v = rawV.m;
  }

  const style: CellStyle = {};
  if (rawV.bl === 1 || rawV.bl === true) style.bold = true;
  if (rawV.it === 1 || rawV.it === true) style.italic = true;
  if (rawV.cl === 1 || rawV.cl === true) style.strike = true;
  // Luckysheet/FortuneSheet ht: 0 = center, 1 = left, 2 = right; vt: 0 = middle, 1 = top, 2 = bottom
  if (rawV.ht === 0) style.align = "center";
  else if (rawV.ht === 1) style.align = "left";
  else if (rawV.ht === 2) style.align = "right";
  if (rawV.vt === 0) style.vAlign = "middle";
  else if (rawV.vt === 1) style.vAlign = "top";
  else if (rawV.vt === 2) style.vAlign = "bottom";

  const cleanedStyle = cleanCellStyle(style);
  if (cleanedStyle) cell.s = cleanedStyle;
  return cleanCellData(cell);
}
