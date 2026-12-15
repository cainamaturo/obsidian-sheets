import {
  isCellError,
  makeCellError,
  type EvaluatedValue,
} from "../../model/types";

export type FormulaArg = EvaluatedValue | EvaluatedValue[][];

export type FormulaFn = (args: FormulaArg[]) => EvaluatedValue;

export interface FunctionDoc {
  name: string;
  signature: string;
  summary: string;
}

export function isMatrix(arg: FormulaArg): arg is EvaluatedValue[][] {
  return Array.isArray(arg);
}

export function asScalar(arg: FormulaArg | undefined): EvaluatedValue {
  if (arg === undefined) return null;
  if (isMatrix(arg)) {
    return arg[0]?.[0] ?? null;
  }
  return arg;
}

export function toNumber(val: EvaluatedValue): number | null {
  if (val === null) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "boolean") return val ? 1 : 0;
  if (isCellError(val)) return null;
  const trimmed = val.trim();
  if (trimmed === "") return 0;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toStrictNumber(val: EvaluatedValue): number | null {
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  return null;
}

export function toBoolean(val: EvaluatedValue): boolean | null {
  if (val === null) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  if (isCellError(val)) return null;
  const upper = val.trim().toUpperCase();
  if (upper === "TRUE") return true;
  if (upper === "FALSE") return false;
  return null;
}

export function toText(val: EvaluatedValue): string {
  if (val === null) return "";
  if (isCellError(val)) return val.code;
  if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
  return String(val);
}

export function compareValues(a: EvaluatedValue, b: EvaluatedValue): number {
  const na = a === null ? 0 : a;
  const nb = b === null ? 0 : b;
  if (typeof na === "number" && typeof nb === "number") {
    return na === nb ? 0 : na < nb ? -1 : 1;
  }
  if (typeof na === "boolean" && typeof nb === "boolean") {
    return na === nb ? 0 : na ? 1 : -1;
  }
  if (typeof na === "string" && typeof nb === "string") {
    return na.toLowerCase().localeCompare(nb.toLowerCase());
  }
  // Spreadsheet rank order: number < string < boolean
  const rank = (v: EvaluatedValue): number => {
    if (typeof v === "number") return 0;
    if (typeof v === "string") return 1;
    if (typeof v === "boolean") return 2;
    return 3;
  };
  return rank(na) - rank(nb);
}

export function flattenMatrix(arg: FormulaArg): EvaluatedValue[] {
  if (!isMatrix(arg)) return [arg];
  const out: EvaluatedValue[] = [];
  for (const row of arg) {
    for (const cell of row) {
      out.push(cell);
    }
  }
  return out;
}

export function collectNumericArgs(
  args: FormulaArg[],
): { numbers: number[]; error?: EvaluatedValue } {
  const numbers: number[] = [];
  for (const arg of args) {
    if (isMatrix(arg)) {
      for (const row of arg) {
        for (const v of row) {
          if (isCellError(v)) return { numbers, error: v };
          if (typeof v === "number" && Number.isFinite(v)) {
            numbers.push(v);
          }
        }
      }
    } else {
      if (isCellError(arg)) return { numbers, error: arg };
      const n = toNumber(arg);
      if (n === null) {
        return { numbers, error: makeCellError("#VALUE!") };
      }
      if (arg !== null) numbers.push(n);
    }
  }
  return { numbers };
}

export function buildCriteriaMatcher(
  criteriaVal: EvaluatedValue,
): (candidate: EvaluatedValue) => boolean {
  if (criteriaVal === null) {
    return (c) => c === null || c === "";
  }
  if (typeof criteriaVal === "number" || typeof criteriaVal === "boolean") {
    return (c) => c === criteriaVal;
  }
  if (isCellError(criteriaVal)) {
    return (c) => isCellError(c) && c.code === criteriaVal.code;
  }
  const str = criteriaVal.trim();
  const opMatch = /^(<=|>=|<>|!=|=|<|>)(.*)$/.exec(str);
  if (opMatch) {
    const op = opMatch[1]!;
    const rawTarget = opMatch[2]!.trim();
    const numTarget = rawTarget === "" ? Number.NaN : Number(rawTarget);
    const isNum = Number.isFinite(numTarget);
    return (c) => {
      if (isCellError(c)) return false;
      if (isNum) {
        if (typeof c !== "number") return op === "<>" || op === "!=";
        if (op === "=") return c === numTarget;
        if (op === "<>" || op === "!=") return c !== numTarget;
        if (op === "<") return c < numTarget;
        if (op === "<=") return c <= numTarget;
        if (op === ">") return c > numTarget;
        if (op === ">=") return c >= numTarget;
      }
      const cText = toText(c).toLowerCase();
      const tText = rawTarget.toLowerCase();
      if (op === "=") return cText === tText;
      if (op === "<>" || op === "!=") return cText !== tText;
      if (op === "<") return cText < tText;
      if (op === "<=") return cText <= tText;
      if (op === ">") return cText > tText;
      if (op === ">=") return cText >= tText;
      return false;
    };
  }

  // Wildcard matching (* and ?)
  if (str.includes("*") || str.includes("?")) {
    const escaped = str
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".");
    const re = new RegExp(`^${escaped}$`, "i");
    return (c) => typeof c === "string" && re.test(c);
  }

  const numCriteria = str === "" ? Number.NaN : Number(str);
  const lower = str.toLowerCase();
  return (c) => {
    if (c === null) return str === "";
    if (typeof c === "number" && Number.isFinite(numCriteria)) {
      return c === numCriteria;
    }
    if (typeof c === "string") {
      return c.toLowerCase() === lower;
    }
    if (typeof c === "boolean") {
      return (c ? "true" : "false") === lower;
    }
    return false;
  };
}

export function parseDateValue(val: EvaluatedValue): Date | null {
  if (typeof val === "number" && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(trimmed);
  if (iso) {
    const y = Number.parseInt(iso[1]!, 10);
    const m = Number.parseInt(iso[2]!, 10);
    const d = Number.parseInt(iso[3]!, 10);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    ) {
      return dt;
    }
    return null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

export function formatIsoDate(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function firstError(args: FormulaArg[]): EvaluatedValue | null {
  for (const arg of args) {
    if (isMatrix(arg)) continue;
    if (isCellError(arg)) return arg;
  }
  return null;
}
