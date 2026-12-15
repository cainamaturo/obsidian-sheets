import { compareValues } from "../../formula/functions";
import { shiftFormulaReferences } from "../../formula/refs";
import { addressToCoord, coordToAddress } from "../../model/address";
import { getSheetUsedBounds } from "../../model/document";
import type { CellData, EvaluatedValue } from "../../model/types";
import type { StoreContext } from "../context";
import { cloneCell } from "./helpers";

export function sortByColumn(
  ctx: StoreContext,
  col: number,
  direction: "asc" | "desc",
  opts?: { startRow?: number; endRow?: number },
): void {
  const sheet = ctx.getActiveSheet();
  const used = getSheetUsedBounds(sheet);
  const startRow = opts?.startRow ?? (sheet.frozenRows ?? 0);
  const endRow = opts?.endRow ?? used.maxRow;
  if (endRow <= startRow) return;

  // Pre-collect row values and raw cells
  const rowItems: Array<{
    origRow: number;
    sortVal: EvaluatedValue;
    cells: Array<{ col: number; data: CellData }>;
  }> = [];

  const rowMap = new Map<number, Array<{ col: number; data: CellData }>>();
  for (const [addr, cell] of Object.entries(sheet.cells)) {
    const coord = addressToCoord(addr);
    if (!coord || coord.row < startRow || coord.row > endRow) continue;
    let list = rowMap.get(coord.row);
    if (!list) {
      list = [];
      rowMap.set(coord.row, list);
    }
    list.push({ col: coord.col, data: cell });
  }

  for (let r = startRow; r <= endRow; r++) {
    rowItems.push({
      origRow: r,
      sortVal: ctx.engine.getValue(sheet, r, col),
      cells: rowMap.get(r) ?? [],
    });
  }

  const factor = direction === "asc" ? 1 : -1;
  rowItems.sort((a, b) => {
    const aEmpty = a.sortVal === null || a.sortVal === "";
    const bEmpty = b.sortVal === null || b.sortVal === "";
    // Always place blank rows at the bottom for clean tables
    if (aEmpty && bEmpty) return a.origRow - b.origRow;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    const cmp = compareValues(a.sortVal, b.sortVal);
    return cmp !== 0 ? cmp * factor : a.origRow - b.origRow;
  });

  ctx.runStructuralMutation(() => {
    // Remove cells in sorted row band
    for (const addr of Object.keys(sheet.cells)) {
      const coord = addressToCoord(addr);
      if (coord && coord.row >= startRow && coord.row <= endRow) {
        delete sheet.cells[addr];
      }
    }
    // Write back in sorted order, shifting intra-row relative references if needed
    for (let i = 0; i < rowItems.length; i++) {
      const destRow = startRow + i;
      const item = rowItems[i]!;
      const deltaRow = destRow - item.origRow;
      for (const { col: c, data } of item.cells) {
        const cloned = cloneCell(data)!;
        if (cloned.f && deltaRow !== 0) {
          cloned.f = shiftFormulaReferences(cloned.f, deltaRow, 0);
        }
        sheet.cells[coordToAddress(destRow, c)] = cloned;
      }
    }
  });
}
