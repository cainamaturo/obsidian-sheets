import type {
  CellCoord,
  CellData,
  CellRange,
  WorkbookData,
} from "../model/types";

export interface SelectionSnapshot {
  sheetId: string;
  activeCell: CellCoord;
  selection: CellRange;
}

export interface CellDelta {
  sheetId: string;
  row: number;
  col: number;
  before: CellData | undefined;
  after: CellData | undefined;
}

export type HistoryEntry =
  | {
      kind: "cells";
      deltas: CellDelta[];
      beforeSelection: SelectionSnapshot;
      afterSelection: SelectionSnapshot;
    }
  | {
      kind: "snapshot";
      beforeWorkbook: WorkbookData;
      afterWorkbook: WorkbookData;
      beforeSelection: SelectionSnapshot;
      afterSelection: SelectionSnapshot;
    };

export class UndoHistory {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  constructor(private readonly maxEntries = 100) {}

  push(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  popUndo(): HistoryEntry | undefined {
    const entry = this.undoStack.pop();
    if (entry) this.redoStack.push(entry);
    return entry;
  }

  popRedo(): HistoryEntry | undefined {
    const entry = this.redoStack.pop();
    if (entry) this.undoStack.push(entry);
    return entry;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
