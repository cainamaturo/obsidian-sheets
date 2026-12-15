import {
  expandRangeForMerges,
  findMergeAt,
  parseSheetMerges,
} from "../../model/merges";
import type { CellCoord } from "../../model/types";
import type { StoreContext } from "../context";
import { clamp } from "./helpers";

export function setSelection(
  ctx: StoreContext,
  active: CellCoord,
  anchor?: CellCoord,
): void {
  const sheet = ctx.getActiveSheet();
  const clampedActive = {
    row: clamp(active.row, 0, sheet.rowCount - 1),
    col: clamp(active.col, 0, sheet.colCount - 1),
  };
  const merges = parseSheetMerges(sheet);
  if (!anchor) {
    const hit = findMergeAt(merges, clampedActive.row, clampedActive.col);
    if (hit) {
      ctx.setSelectionRaw(
        { ...hit.start },
        { start: { ...hit.start }, end: { ...hit.end } },
      );
    } else {
      ctx.setSelectionRaw(clampedActive, {
        start: { ...clampedActive },
        end: { ...clampedActive },
      });
    }
    ctx.emit({ type: "selection" });
    return;
  }

  const clampedAnchor = {
    row: clamp(anchor.row, 0, sheet.rowCount - 1),
    col: clamp(anchor.col, 0, sheet.colCount - 1),
  };
  const expanded = expandRangeForMerges(merges, {
    start: clampedAnchor,
    end: clampedActive,
  });
  const activeMerge = findMergeAt(merges, clampedActive.row, clampedActive.col);
  ctx.setSelectionRaw(
    activeMerge ? { ...activeMerge.start } : clampedActive,
    expanded,
  );
  ctx.emit({ type: "selection" });
}

export function extendSelectionTo(ctx: StoreContext, target: CellCoord): void {
  const sheet = ctx.getActiveSheet();
  const clampedTarget = {
    row: clamp(target.row, 0, sheet.rowCount - 1),
    col: clamp(target.col, 0, sheet.colCount - 1),
  };
  const active = ctx.getActiveCell();
  const rawSel = ctx.getRawSelection();
  const merges = parseSheetMerges(sheet);
  if (merges.length === 0) {
    ctx.setSelectionRaw(active, {
      start: { ...rawSel.start },
      end: clampedTarget,
    });
  } else {
    const expanded = expandRangeForMerges(merges, {
      start: active,
      end: clampedTarget,
    });
    ctx.setSelectionRaw(active, expanded);
  }
  ctx.emit({ type: "selection" });
}

export function selectRow(ctx: StoreContext, row: number, extend = false): void {
  const sheet = ctx.getActiveSheet();
  const r = clamp(row, 0, sheet.rowCount - 1);
  if (extend) {
    const rawSel = ctx.getRawSelection();
    ctx.setSelectionRaw(ctx.getActiveCell(), {
      start: { row: rawSel.start.row, col: 0 },
      end: { row: r, col: sheet.colCount - 1 },
    });
  } else {
    ctx.setSelectionRaw(
      { row: r, col: 0 },
      {
        start: { row: r, col: 0 },
        end: { row: r, col: sheet.colCount - 1 },
      },
    );
  }
  ctx.emit({ type: "selection" });
}

export function selectColumn(
  ctx: StoreContext,
  col: number,
  extend = false,
): void {
  const sheet = ctx.getActiveSheet();
  const c = clamp(col, 0, sheet.colCount - 1);
  if (extend) {
    const rawSel = ctx.getRawSelection();
    ctx.setSelectionRaw(ctx.getActiveCell(), {
      start: { row: 0, col: rawSel.start.col },
      end: { row: sheet.rowCount - 1, col: c },
    });
  } else {
    ctx.setSelectionRaw(
      { row: 0, col: c },
      {
        start: { row: 0, col: c },
        end: { row: sheet.rowCount - 1, col: c },
      },
    );
  }
  ctx.emit({ type: "selection" });
}

export function selectAll(ctx: StoreContext): void {
  const sheet = ctx.getActiveSheet();
  ctx.setSelectionRaw(ctx.getActiveCell(), {
    start: { row: 0, col: 0 },
    end: { row: sheet.rowCount - 1, col: sheet.colCount - 1 },
  });
  ctx.emit({ type: "selection" });
}

export function clampSelection(ctx: StoreContext): void {
  const sheet = ctx.getActiveSheet();
  const active = ctx.getActiveCell();
  const rawSel = ctx.getRawSelection();
  ctx.setSelectionRaw(
    {
      row: clamp(active.row, 0, sheet.rowCount - 1),
      col: clamp(active.col, 0, sheet.colCount - 1),
    },
    {
      start: {
        row: clamp(rawSel.start.row, 0, sheet.rowCount - 1),
        col: clamp(rawSel.start.col, 0, sheet.colCount - 1),
      },
      end: {
        row: clamp(rawSel.end.row, 0, sheet.rowCount - 1),
        col: clamp(rawSel.end.col, 0, sheet.colCount - 1),
      },
    },
  );
}
