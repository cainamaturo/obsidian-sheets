import { addressToCoord, coordToAddress } from "../model/address";
import { getSheetByName, getSheetUsedBounds } from "../model/document";
import {
  makeCellError,
  type EvaluatedValue,
  type SheetData,
  type WorkbookData,
} from "../model/types";
import { evaluateNode } from "./evaluator";
import { parseFormula, type FormulaNode, type ParsedFormula } from "./parser";

interface RangeSub {
  formulaKey: string;
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
}

interface FormulaDeps {
  direct: Set<string>;
  ranges: Array<{
    sheetId: string;
    minRow: number;
    maxRow: number;
    minCol: number;
    maxCol: number;
  }>;
}

export interface CellRefKey {
  sheetId: string;
  row: number;
  col: number;
}

export function makeCellKey(sheetId: string, row: number, col: number): string {
  return `${sheetId}!${row},${col}`;
}

export function parseCellKey(key: string): CellRefKey {
  const bang = key.indexOf("!");
  const comma = key.indexOf(",", bang + 1);
  return {
    sheetId: key.slice(0, bang),
    row: Number.parseInt(key.slice(bang + 1, comma), 10),
    col: Number.parseInt(key.slice(comma + 1), 10),
  };
}

export type ExchangeRateProvider = (from: string, to: string) => number | null;

/**
 * Incremental, range-aware formula engine.
 * Range dependencies (e.g. SUM(C2:C10000)) are tracked as bounding intervals
 * rather than expanding per-cell edges, keeping memory O(formulas) and edits fast.
 */
export class FormulaEngine {
  private values = new Map<string, EvaluatedValue>();
  private astCache = new Map<string, ParsedFormula>();
  private formulaDeps = new Map<string, FormulaDeps>();
  private directDependents = new Map<string, Set<string>>();
  private sheetRangeSubs = new Map<string, RangeSub[]>();
  private usedBoundsCache = new Map<string, { maxRow: number; maxCol: number }>();
  private rateProvider?: ExchangeRateProvider;

  constructor(rateProvider?: ExchangeRateProvider) {
    this.rateProvider = rateProvider;
  }

  setExchangeRateProvider(provider: ExchangeRateProvider | undefined): void {
    this.rateProvider = provider;
  }

  rebuild(workbook: WorkbookData): void {
    this.values.clear();
    this.formulaDeps.clear();
    this.directDependents.clear();
    this.sheetRangeSubs.clear();
    this.usedBoundsCache.clear();

    const formulaKeys: string[] = [];

    for (const sheet of workbook.sheets) {
      this.usedBoundsCache.set(sheet.id, getSheetUsedBounds(sheet));
      for (const [addr, cell] of Object.entries(sheet.cells)) {
        const coord = addressToCoord(addr);
        if (!coord) continue;
        const key = makeCellKey(sheet.id, coord.row, coord.col);
        if (cell.f !== undefined) {
          formulaKeys.push(key);
          this.registerFormulaDeps(workbook, sheet.id, key, cell.f);
        } else if (cell.v !== undefined) {
          this.values.set(key, cell.v);
        }
      }
    }

    this.evaluateDirtySet(workbook, new Set(formulaKeys));
  }

  invalidateCells(
    workbook: WorkbookData,
    changed: CellRefKey[],
  ): CellRefKey[] {
    if (changed.length === 0) return [];

    // Update cached sheet bounds for touched sheets
    const touchedSheets = new Set(changed.map((c) => c.sheetId));
    for (const sheetId of touchedSheets) {
      const sheet = workbook.sheets.find((s) => s.id === sheetId);
      if (sheet) {
        this.usedBoundsCache.set(sheet.id, getSheetUsedBounds(sheet));
      }
    }

    const dirtyFormulas = new Set<string>();
    const changedKeys: string[] = [];

    for (const ref of changed) {
      const sheet = workbook.sheets.find((s) => s.id === ref.sheetId);
      const key = makeCellKey(ref.sheetId, ref.row, ref.col);
      changedKeys.push(key);

      // Remove old dependency edges for this cell
      this.unregisterFormulaDeps(key);

      const cell = sheet?.cells[coordToAddress(ref.row, ref.col)];
      if (cell?.f !== undefined) {
        this.registerFormulaDeps(workbook, ref.sheetId, key, cell.f);
        dirtyFormulas.add(key);
      } else if (cell?.v !== undefined) {
        this.values.set(key, cell.v);
      } else {
        this.values.delete(key);
      }
    }

    // BFS outward from changed cells through direct and range dependents
    const queue = [...changedKeys];
    const visited = new Set<string>(changedKeys);

    while (queue.length > 0) {
      const current = queue.shift()!;
      const direct = this.directDependents.get(current);
      if (direct) {
        for (const depFormula of direct) {
          if (!visited.has(depFormula)) {
            visited.add(depFormula);
            dirtyFormulas.add(depFormula);
            queue.push(depFormula);
          }
        }
      }

      const { sheetId, row, col } = parseCellKey(current);
      const subs = this.sheetRangeSubs.get(sheetId);
      if (subs) {
        for (const sub of subs) {
          if (
            row >= sub.minRow &&
            row <= sub.maxRow &&
            col >= sub.minCol &&
            col <= sub.maxCol &&
            !visited.has(sub.formulaKey)
          ) {
            visited.add(sub.formulaKey);
            dirtyFormulas.add(sub.formulaKey);
            queue.push(sub.formulaKey);
          }
        }
      }
    }

    this.evaluateDirtySet(workbook, dirtyFormulas);

    const affected = new Set<string>([...changedKeys, ...dirtyFormulas]);
    return [...affected].map(parseCellKey);
  }

  getValue(sheet: SheetData, row: number, col: number): EvaluatedValue {
    const key = makeCellKey(sheet.id, row, col);
    if (this.values.has(key)) {
      return this.values.get(key) ?? null;
    }
    const cell = sheet.cells[coordToAddress(row, col)];
    if (!cell) return null;
    if (cell.f !== undefined) return null;
    return cell.v ?? null;
  }

  private getParsedFormula(formula: string): ParsedFormula {
    let cached = this.astCache.get(formula);
    if (!cached) {
      cached = parseFormula(formula);
      if (this.astCache.size > 10_000) {
        this.astCache.clear();
      }
      this.astCache.set(formula, cached);
    }
    return cached;
  }

  private unregisterFormulaDeps(formulaKey: string): void {
    const prev = this.formulaDeps.get(formulaKey);
    if (!prev) return;

    for (const depKey of prev.direct) {
      const set = this.directDependents.get(depKey);
      if (set) {
        set.delete(formulaKey);
        if (set.size === 0) this.directDependents.delete(depKey);
      }
    }

    if (prev.ranges.length > 0) {
      const touchedSheetIds = new Set(prev.ranges.map((r) => r.sheetId));
      for (const sheetId of touchedSheetIds) {
        const subs = this.sheetRangeSubs.get(sheetId);
        if (!subs) continue;
        const filtered = subs.filter((s) => s.formulaKey !== formulaKey);
        if (filtered.length === 0) {
          this.sheetRangeSubs.delete(sheetId);
        } else {
          this.sheetRangeSubs.set(sheetId, filtered);
        }
      }
    }

    this.formulaDeps.delete(formulaKey);
  }

  private registerFormulaDeps(
    workbook: WorkbookData,
    currentSheetId: string,
    formulaKey: string,
    formula: string,
  ): void {
    const parsed = this.getParsedFormula(formula);
    if (!parsed.ast) return;

    const deps: FormulaDeps = { direct: new Set(), ranges: [] };
    this.collectNodeDeps(workbook, currentSheetId, parsed.ast, deps);
    this.formulaDeps.set(formulaKey, deps);

    for (const depKey of deps.direct) {
      let set = this.directDependents.get(depKey);
      if (!set) {
        set = new Set();
        this.directDependents.set(depKey, set);
      }
      set.add(formulaKey);
    }

    for (const r of deps.ranges) {
      let subs = this.sheetRangeSubs.get(r.sheetId);
      if (!subs) {
        subs = [];
        this.sheetRangeSubs.set(r.sheetId, subs);
      }
      subs.push({ formulaKey, ...r });
    }
  }

  private collectNodeDeps(
    workbook: WorkbookData,
    currentSheetId: string,
    node: FormulaNode,
    out: FormulaDeps,
  ): void {
    switch (node.type) {
      case "cellRef": {
        const targetId = node.sheet
          ? getSheetByName(workbook, node.sheet)?.id
          : currentSheetId;
        if (targetId) {
          out.direct.add(makeCellKey(targetId, node.row, node.col));
        }
        return;
      }
      case "rangeRef": {
        const targetId = node.sheet
          ? getSheetByName(workbook, node.sheet)?.id
          : currentSheetId;
        if (!targetId) return;
        const minRow =
          node.startRow !== null && node.endRow !== null
            ? Math.min(node.startRow, node.endRow)
            : (node.startRow ?? node.endRow ?? 0);
        const maxRow =
          node.startRow !== null && node.endRow !== null
            ? Math.max(node.startRow, node.endRow)
            : Number.POSITIVE_INFINITY;
        const minCol =
          node.startCol !== null && node.endCol !== null
            ? Math.min(node.startCol, node.endCol)
            : (node.startCol ?? node.endCol ?? 0);
        const maxCol =
          node.startCol !== null && node.endCol !== null
            ? Math.max(node.startCol, node.endCol)
            : Number.POSITIVE_INFINITY;
        out.ranges.push({
          sheetId: targetId,
          minRow,
          maxRow,
          minCol,
          maxCol,
        });
        return;
      }
      case "unary":
        this.collectNodeDeps(workbook, currentSheetId, node.operand, out);
        return;
      case "binary":
        this.collectNodeDeps(workbook, currentSheetId, node.left, out);
        this.collectNodeDeps(workbook, currentSheetId, node.right, out);
        return;
      case "call":
        for (const arg of node.args) {
          this.collectNodeDeps(workbook, currentSheetId, arg, out);
        }
        return;
      default:
        return;
    }
  }

  private evaluateDirtySet(
    workbook: WorkbookData,
    dirtyFormulas: Set<string>,
  ): void {
    if (dirtyFormulas.size === 0) return;

    const sheetMap = new Map<string, SheetData>();
    for (const s of workbook.sheets) sheetMap.set(s.id, s);

    // 0 = unvisited, 1 = visiting (active stack -> cycle), 2 = done
    const state = new Map<string, 0 | 1 | 2>();

    const evalKey = (key: string): EvaluatedValue => {
      const st = state.get(key) ?? 0;
      if (st === 1) {
        return makeCellError("#CYCLE!", "Circular reference detected");
      }
      if (st === 2) {
        return this.values.get(key) ?? null;
      }
      if (!dirtyFormulas.has(key)) {
        return this.values.get(key) ?? null;
      }

      const { sheetId, row, col } = parseCellKey(key);
      const sheet = sheetMap.get(sheetId);
      if (!sheet) {
        state.set(key, 2);
        return null;
      }

      const cell = sheet.cells[coordToAddress(row, col)];
      if (!cell || cell.f === undefined) {
        const val = cell?.v ?? null;
        if (val === null) this.values.delete(key);
        else this.values.set(key, val);
        state.set(key, 2);
        return val;
      }

      state.set(key, 1);
      const parsed = this.getParsedFormula(cell.f);
      let result: EvaluatedValue;
      if (!parsed.ast) {
        result = makeCellError("#ERROR!", parsed.error);
      } else {
        result = evaluateNode(parsed.ast, {
          currentSheetId: sheetId,
          resolveSheetId: (name) =>
            name ? (getSheetByName(workbook, name)?.id ?? null) : sheetId,
          getCellValue: (targetSheetId, r, c) => {
            const depKey = makeCellKey(targetSheetId, r, c);
            if (dirtyFormulas.has(depKey)) {
              return evalKey(depKey);
            }
            if (this.values.has(depKey)) {
              return this.values.get(depKey) ?? null;
            }
            const targetSheet = sheetMap.get(targetSheetId);
            if (!targetSheet) return makeCellError("#REF!");
            const targetCell = targetSheet.cells[coordToAddress(r, c)];
            return targetCell?.v ?? null;
          },
          getSheetUsedBounds: (targetSheetId) =>
            this.usedBoundsCache.get(targetSheetId) ?? { maxRow: -1, maxCol: -1 },
          getExchangeRate: this.rateProvider,
        });
      }

      this.values.set(key, result);
      state.set(key, 2);
      return result;
    };

    for (const key of dirtyFormulas) {
      if ((state.get(key) ?? 0) === 0) {
        evalKey(key);
      }
    }
  }
}
