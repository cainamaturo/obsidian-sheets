import type { CellRefKey } from "../formula/graph";
import type { CellData } from "../model/types";

export type BorderPreset =
  | "all"
  | "inner"
  | "horizontal"
  | "vertical"
  | "outer"
  | "left"
  | "top"
  | "right"
  | "bottom"
  | "clear";

export type MergeMode = "all" | "horizontal" | "vertical";

export type StoreEventType =
  | "cells"
  | "selection"
  | "structure"
  | "sheet"
  | "reset";

export interface StoreEvent {
  type: StoreEventType;
  affectedCells?: CellRefKey[];
}

export type StoreListener = (event: StoreEvent) => void;

export interface SelectionSummary {
  count: number;
  numericCount: number;
  sum: number;
  average: number;
  min: number;
  max: number;
}

export interface InternalClipboardBlock {
  rows: number;
  cols: number;
  cells: Array<Array<CellData | undefined>>;
}
