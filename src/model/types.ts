export const SEMANTIC_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "pink",
  "muted",
] as const;

export type SemanticColor = (typeof SEMANTIC_COLORS)[number];
export type HexColor = `#${string}`;
export type ColorValue = SemanticColor | HexColor;

export const TEXT_OVERFLOW_MODES = ["overflow", "wrap", "clip"] as const;
export type TextOverflowMode = (typeof TEXT_OVERFLOW_MODES)[number];

export const BORDER_STYLES = [
  "thin",
  "medium",
  "dashed",
  "dotted",
  "double",
] as const;
export type BorderStyleKind = (typeof BORDER_STYLES)[number];

export interface BorderEdge {
  style: BorderStyleKind;
  color?: ColorValue;
}

export interface CellBorders {
  top?: BorderEdge;
  right?: BorderEdge;
  bottom?: BorderEdge;
  left?: BorderEdge;
}

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isSemanticColor(value: string): value is SemanticColor {
  return (SEMANTIC_COLORS as readonly string[]).includes(value);
}

export function isValidColorValue(value: unknown): value is ColorValue {
  if (typeof value !== "string") return false;
  return isSemanticColor(value) || HEX_COLOR_RE.test(value);
}

export const CELL_ALIGNS = ["left", "center", "right"] as const;
export type CellAlign = (typeof CELL_ALIGNS)[number];

export const CELL_VALIGNS = ["top", "middle", "bottom"] as const;
export type CellVAlign = (typeof CELL_VALIGNS)[number];

export const FONT_PRESET_IDS = ["sans", "serif", "mono"] as const;
export type FontPresetId = (typeof FONT_PRESET_IDS)[number];

export function sanitizeFontFamily(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[;{}<>"'`\\\r\n]/g, "").trim().slice(0, 64);
  return cleaned.length > 0 ? cleaned : undefined;
}

export const FORMAT_TYPES = [
  "auto",
  "text",
  "number",
  "currency",
  "percent",
  "date",
] as const;
export type FormatType = (typeof FORMAT_TYPES)[number];

export interface CellFormat {
  type: FormatType;
  currency?: string;
  decimals?: number;
  thousands?: boolean;
}

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  fontFamily?: string;
  fontSize?: number;
  align?: CellAlign;
  vAlign?: CellVAlign;
  /** Legacy boolean kept only for backward-compatible reading; canonical field is `overflow`. */
  wrap?: boolean;
  overflow?: TextOverflowMode;
  bg?: ColorValue;
  fg?: ColorValue;
  borders?: CellBorders;
  format?: CellFormat;
}

export type CellPrimitive = string | number | boolean;

export interface CellData {
  /** Literal value (omitted when cell holds a formula or is empty). */
  v?: CellPrimitive;
  /** Formula string starting with '=' (omitted for literal cells). */
  f?: string;
  /** Optional cell-level style overrides. */
  s?: CellStyle;
}

export interface ColumnMeta {
  width?: number;
  align?: CellAlign;
  format?: CellFormat;
  hidden?: boolean;
}

export interface RowMeta {
  height?: number;
  hidden?: boolean;
}

export interface SheetData {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
  frozenRows?: number;
  frozenCols?: number;
  columns?: Record<string, ColumnMeta>;
  rows?: Record<string, RowMeta>;
  /** Optional merged cell ranges in canonical A1:B2 notation (omitted when empty). */
  merges?: string[];
  cells: Record<string, CellData>;
}

export interface WorkbookData {
  version: 1;
  activeSheet?: string;
  sheets: SheetData[];
}

export interface CellCoord {
  row: number;
  col: number;
}

export interface CellRange {
  start: CellCoord;
  end: CellCoord;
}

export type CellErrorCode =
  | "#DIV/0!"
  | "#VALUE!"
  | "#REF!"
  | "#NAME?"
  | "#N/A"
  | "#NUM!"
  | "#CYCLE!"
  | "#ERROR!";

export interface CellError {
  kind: "error";
  code: CellErrorCode;
  message?: string;
}

export type EvaluatedValue = string | number | boolean | null | CellError;

export function isCellError(value: EvaluatedValue): value is CellError {
  return (
    typeof value === "object" && value !== null && value.kind === "error"
  );
}

export function makeCellError(
  code: CellErrorCode,
  message?: string,
): CellError {
  return message ? { kind: "error", code, message } : { kind: "error", code };
}
