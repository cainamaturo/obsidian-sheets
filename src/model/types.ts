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

export const CELL_ALIGNS = ["left", "center", "right"] as const;
export type CellAlign = (typeof CELL_ALIGNS)[number];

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
  align?: CellAlign;
  wrap?: boolean;
  bg?: SemanticColor;
  fg?: SemanticColor;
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
