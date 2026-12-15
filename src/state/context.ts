import type { FormulaEngine } from "../formula/graph";
import type { UndoHistory, SelectionSnapshot } from "../history/history";
import type {
  CellCoord,
  CellData,
  CellRange,
  EvaluatedValue,
  SheetData,
  WorkbookData,
} from "../model/types";
import type { StoreEvent, StoreEventType } from "./types";

export interface StoreContext {
  getWorkbook(): WorkbookData;
  readonly engine: FormulaEngine;
  readonly history: UndoHistory;
  emit(event: StoreEvent): void;
  markDirty(): void;
  getActiveSheet(): SheetData;
  getActiveCell(): CellCoord;
  getSelection(): CellRange;
  getRawSelection(): CellRange;
  setSelectionRaw(active: CellCoord, selection: CellRange): void;
  captureSelection(): SelectionSnapshot;
  clampSelection(): void;
  getCellData(row: number, col: number, sheet?: SheetData): CellData | undefined;
  getEvaluatedValue(row: number, col: number, sheet?: SheetData): EvaluatedValue;
  runStructuralMutation(
    fn: () => void,
    eventType?: StoreEventType,
    skipFormulaRebuild?: boolean,
  ): void;
}
