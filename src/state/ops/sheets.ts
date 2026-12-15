import {
  createEmptySheet,
  getSheetById,
  uniqueSheetName,
} from "../../model/document";
import type { SheetData } from "../../model/types";
import type { StoreContext } from "../context";
import { rewriteAllWorkbookFormulas } from "./structure";

export function setActiveSheet(ctx: StoreContext, sheetId: string): void {
  const wb = ctx.getWorkbook();
  if (!getSheetById(wb, sheetId)) return;
  if (wb.activeSheet === sheetId) return;
  wb.activeSheet = sheetId;
  ctx.setSelectionRaw(
    { row: 0, col: 0 },
    { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } },
  );
  ctx.emit({ type: "sheet" });
}

export function addSheet(
  ctx: StoreContext,
  name?: string,
  opts?: { rowCount?: number; colCount?: number; frozenRows?: number },
): SheetData {
  const wb = ctx.getWorkbook();
  const newName = uniqueSheetName(
    wb,
    name ?? `Sheet ${wb.sheets.length + 1}`,
  );
  const created = createEmptySheet(newName, opts);
  ctx.runStructuralMutation(() => {
    wb.sheets.push(created);
    wb.activeSheet = created.id;
    ctx.setSelectionRaw(
      { row: 0, col: 0 },
      { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } },
    );
  }, "sheet");
  return created;
}

export function appendSheets(
  ctx: StoreContext,
  incoming: SheetData[],
): SheetData[] {
  if (incoming.length === 0) return [];
  const wb = ctx.getWorkbook();
  const added: SheetData[] = [];
  ctx.runStructuralMutation(() => {
    const usedIds = new Set(wb.sheets.map((s) => s.id));
    for (const src of incoming) {
      const clone = structuredClone(src);
      while (!clone.id || usedIds.has(clone.id)) {
        clone.id = createEmptySheet().id;
      }
      usedIds.add(clone.id);
      clone.name = uniqueSheetName(wb, clone.name);
      wb.sheets.push(clone);
      added.push(clone);
    }
    if (added[0]) {
      wb.activeSheet = added[0].id;
      ctx.setSelectionRaw(
        { row: 0, col: 0 },
        { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } },
      );
    }
  }, "sheet");
  return added;
}

export function duplicateSheet(
  ctx: StoreContext,
  sheetId: string,
): SheetData | undefined {
  const wb = ctx.getWorkbook();
  const source = getSheetById(wb, sheetId);
  if (!source) return undefined;
  const copy = structuredClone(source);
  copy.id = createEmptySheet().id;
  copy.name = uniqueSheetName(wb, `${source.name} copy`);
  ctx.runStructuralMutation(() => {
    const idx = wb.sheets.findIndex((s) => s.id === sheetId);
    wb.sheets.splice(idx + 1, 0, copy);
    wb.activeSheet = copy.id;
    ctx.setSelectionRaw(
      { row: 0, col: 0 },
      { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } },
    );
  }, "sheet");
  return copy;
}

export function renameSheet(
  ctx: StoreContext,
  sheetId: string,
  rawNewName: string,
): boolean {
  const wb = ctx.getWorkbook();
  const sheet = getSheetById(wb, sheetId);
  const trimmed = rawNewName.trim();
  if (!sheet || !trimmed || trimmed === sheet.name) return false;
  const collision = wb.sheets.some(
    (s) => s.id !== sheetId && s.name.toLowerCase() === trimmed.toLowerCase(),
  );
  if (collision) return false;

  const oldName = sheet.name;
  ctx.runStructuralMutation(() => {
    sheet.name = trimmed;
    rewriteAllWorkbookFormulas(wb, {
      kind: "rename-sheet",
      oldName,
      newName: trimmed,
    });
  }, "sheet");
  return true;
}

export function deleteSheet(ctx: StoreContext, sheetId: string): boolean {
  const wb = ctx.getWorkbook();
  if (wb.sheets.length <= 1) return false;
  const idx = wb.sheets.findIndex((s) => s.id === sheetId);
  if (idx === -1) return false;

  ctx.runStructuralMutation(() => {
    wb.sheets.splice(idx, 1);
    if (wb.activeSheet === sheetId) {
      const next = wb.sheets[Math.max(0, idx - 1)]!;
      wb.activeSheet = next.id;
      ctx.setSelectionRaw(
        { row: 0, col: 0 },
        { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } },
      );
    }
  }, "sheet");
  return true;
}
