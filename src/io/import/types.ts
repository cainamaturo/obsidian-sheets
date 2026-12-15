import type { SheetData } from "../../model/types";

export type ImportFormat =
  | "csv"
  | "tsv"
  | "txt"
  | "xlsx"
  | "ods"
  | "md"
  | "html"
  | "json"
  | "sheet";

export type ImportDelimiter = "auto" | "," | ";" | "\t" | "|";

export interface ImportOptions {
  format?: ImportFormat;
  delimiter?: ImportDelimiter;
  boldHeader?: boolean;
  freezeFirstRow?: boolean;
  importFormulas?: boolean;
  decimalSep?: "." | ",";
  /** Optional 0-based sheet/table indices to keep; omit to import all. */
  selectedIndices?: number[];
}

export interface ImportResult {
  format: ImportFormat;
  sheets: SheetData[];
  /** Non-fatal warnings (e.g. skipped empty tables or trimmed excess rows). */
  warnings: string[];
}
