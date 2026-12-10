import {
  isCellError,
  makeCellError,
  type EvaluatedValue,
} from "../model/types";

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

function flattenMatrix(arg: FormulaArg): EvaluatedValue[] {
  if (!isMatrix(arg)) return [arg];
  const out: EvaluatedValue[] = [];
  for (const row of arg) {
    for (const cell of row) {
      out.push(cell);
    }
  }
  return out;
}

function collectNumericArgs(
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

function buildCriteriaMatcher(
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

function parseDateValue(val: EvaluatedValue): Date | null {
  if (typeof val === "number" && Number.isFinite(val)) {
    // Support YYYYMMDD or Unix epoch ms / spreadsheet serial fallback? Treat ISO strings primarily.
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

function formatIsoDate(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function firstError(args: FormulaArg[]): EvaluatedValue | null {
  for (const arg of args) {
    if (isMatrix(arg)) continue;
    if (isCellError(arg)) return arg;
  }
  return null;
}

export const BUILTIN_FUNCTIONS = new Map<string, FormulaFn>([
  // --- Math & Aggregation ---
  [
    "SUM",
    (args) => {
      const { numbers, error } = collectNumericArgs(args);
      if (error) return error;
      let total = 0;
      for (const n of numbers) total += n;
      return total;
    },
  ],
  [
    "AVERAGE",
    (args) => {
      const { numbers, error } = collectNumericArgs(args);
      if (error) return error;
      if (numbers.length === 0) return makeCellError("#DIV/0!");
      let total = 0;
      for (const n of numbers) total += n;
      return total / numbers.length;
    },
  ],
  [
    "MIN",
    (args) => {
      const { numbers, error } = collectNumericArgs(args);
      if (error) return error;
      if (numbers.length === 0) return 0;
      let min = numbers[0]!;
      for (let i = 1; i < numbers.length; i++) {
        if (numbers[i]! < min) min = numbers[i]!;
      }
      return min;
    },
  ],
  [
    "MAX",
    (args) => {
      const { numbers, error } = collectNumericArgs(args);
      if (error) return error;
      if (numbers.length === 0) return 0;
      let max = numbers[0]!;
      for (let i = 1; i < numbers.length; i++) {
        if (numbers[i]! > max) max = numbers[i]!;
      }
      return max;
    },
  ],
  [
    "MEDIAN",
    (args) => {
      const { numbers, error } = collectNumericArgs(args);
      if (error) return error;
      if (numbers.length === 0) return makeCellError("#NUM!");
      const sorted = [...numbers].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0
        ? (sorted[mid - 1]! + sorted[mid]!) / 2
        : sorted[mid]!;
    },
  ],
  [
    "COUNT",
    (args) => {
      let count = 0;
      for (const arg of args) {
        for (const v of flattenMatrix(arg)) {
          if (typeof v === "number" && Number.isFinite(v)) count++;
        }
      }
      return count;
    },
  ],
  [
    "COUNTA",
    (args) => {
      let count = 0;
      for (const arg of args) {
        for (const v of flattenMatrix(arg)) {
          if (v !== null && v !== "") count++;
        }
      }
      return count;
    },
  ],
  [
    "COUNTBLANK",
    (args) => {
      let count = 0;
      for (const arg of args) {
        for (const v of flattenMatrix(arg)) {
          if (v === null || v === "") count++;
        }
      }
      return count;
    },
  ],
  [
    "COUNTIF",
    (args) => {
      if (args.length < 2) return makeCellError("#VALUE!");
      const values = flattenMatrix(args[0]!);
      const matcher = buildCriteriaMatcher(asScalar(args[1]));
      let count = 0;
      for (const v of values) {
        if (matcher(v)) count++;
      }
      return count;
    },
  ],
  [
    "COUNTIFS",
    (args) => {
      if (args.length < 2 || args.length % 2 !== 0) {
        return makeCellError("#VALUE!");
      }
      const pairs: Array<{
        values: EvaluatedValue[];
        match: (v: EvaluatedValue) => boolean;
      }> = [];
      for (let i = 0; i < args.length; i += 2) {
        pairs.push({
          values: flattenMatrix(args[i]!),
          match: buildCriteriaMatcher(asScalar(args[i + 1])),
        });
      }
      const len = pairs[0]!.values.length;
      if (pairs.some((p) => p.values.length !== len)) {
        return makeCellError("#VALUE!");
      }
      let count = 0;
      for (let idx = 0; idx < len; idx++) {
        if (pairs.every((p) => p.match(p.values[idx] ?? null))) count++;
      }
      return count;
    },
  ],
  [
    "SUMIF",
    (args) => {
      if (args.length < 2) return makeCellError("#VALUE!");
      const rangeVals = flattenMatrix(args[0]!);
      const matcher = buildCriteriaMatcher(asScalar(args[1]));
      const sumVals = args[2] ? flattenMatrix(args[2]) : rangeVals;
      let total = 0;
      for (let i = 0; i < rangeVals.length; i++) {
        if (matcher(rangeVals[i] ?? null)) {
          const sv = sumVals[i] ?? null;
          if (isCellError(sv)) return sv;
          if (typeof sv === "number" && Number.isFinite(sv)) total += sv;
        }
      }
      return total;
    },
  ],
  [
    "SUMIFS",
    (args) => {
      if (args.length < 3 || (args.length - 1) % 2 !== 0) {
        return makeCellError("#VALUE!");
      }
      const sumVals = flattenMatrix(args[0]!);
      const pairs: Array<{
        values: EvaluatedValue[];
        match: (v: EvaluatedValue) => boolean;
      }> = [];
      for (let i = 1; i < args.length; i += 2) {
        pairs.push({
          values: flattenMatrix(args[i]!),
          match: buildCriteriaMatcher(asScalar(args[i + 1])),
        });
      }
      if (pairs.some((p) => p.values.length !== sumVals.length)) {
        return makeCellError("#VALUE!");
      }
      let total = 0;
      for (let idx = 0; idx < sumVals.length; idx++) {
        if (pairs.every((p) => p.match(p.values[idx] ?? null))) {
          const sv = sumVals[idx] ?? null;
          if (isCellError(sv)) return sv;
          if (typeof sv === "number" && Number.isFinite(sv)) total += sv;
        }
      }
      return total;
    },
  ],
  [
    "AVERAGEIF",
    (args) => {
      if (args.length < 2) return makeCellError("#VALUE!");
      const rangeVals = flattenMatrix(args[0]!);
      const matcher = buildCriteriaMatcher(asScalar(args[1]));
      const avgVals = args[2] ? flattenMatrix(args[2]) : rangeVals;
      let total = 0;
      let count = 0;
      for (let i = 0; i < rangeVals.length; i++) {
        if (matcher(rangeVals[i] ?? null)) {
          const v = avgVals[i] ?? null;
          if (isCellError(v)) return v;
          if (typeof v === "number" && Number.isFinite(v)) {
            total += v;
            count++;
          }
        }
      }
      return count === 0 ? makeCellError("#DIV/0!") : total / count;
    },
  ],
  [
    "SUMPRODUCT",
    (args) => {
      if (args.length === 0) return makeCellError("#VALUE!");
      const arrays = args.map((a) => flattenMatrix(a));
      const len = arrays[0]!.length;
      if (arrays.some((a) => a.length !== len)) {
        return makeCellError("#VALUE!");
      }
      let total = 0;
      for (let i = 0; i < len; i++) {
        let product = 1;
        for (const arr of arrays) {
          const v = arr[i] ?? null;
          if (isCellError(v)) return v;
          product *= typeof v === "number" ? v : 0;
        }
        total += product;
      }
      return total;
    },
  ],
  [
    "ROUND",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      const digits = args[1] !== undefined ? toNumber(asScalar(args[1])) : 0;
      if (n === null || digits === null) return makeCellError("#VALUE!");
      const factor = 10 ** Math.trunc(digits);
      return Math.round((n + Number.EPSILON) * factor) / factor;
    },
  ],
  [
    "ROUNDUP",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      const digits = args[1] !== undefined ? toNumber(asScalar(args[1])) : 0;
      if (n === null || digits === null) return makeCellError("#VALUE!");
      const factor = 10 ** Math.trunc(digits);
      return (n >= 0 ? Math.ceil(n * factor) : Math.floor(n * factor)) / factor;
    },
  ],
  [
    "ROUNDDOWN",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      const digits = args[1] !== undefined ? toNumber(asScalar(args[1])) : 0;
      if (n === null || digits === null) return makeCellError("#VALUE!");
      const factor = 10 ** Math.trunc(digits);
      return Math.trunc(n * factor) / factor;
    },
  ],
  [
    "FLOOR",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      const sig = args[1] !== undefined ? toNumber(asScalar(args[1])) : 1;
      if (n === null || sig === null) return makeCellError("#VALUE!");
      if (sig === 0) return makeCellError("#DIV/0!");
      return Math.floor(n / sig) * sig;
    },
  ],
  [
    "CEILING",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      const sig = args[1] !== undefined ? toNumber(asScalar(args[1])) : 1;
      if (n === null || sig === null) return makeCellError("#VALUE!");
      if (sig === 0) return 0;
      return Math.ceil(n / sig) * sig;
    },
  ],
  [
    "ABS",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      return n === null ? makeCellError("#VALUE!") : Math.abs(n);
    },
  ],
  [
    "MOD",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      const d = toNumber(asScalar(args[1]));
      if (n === null || d === null) return makeCellError("#VALUE!");
      if (d === 0) return makeCellError("#DIV/0!");
      return n - d * Math.floor(n / d);
    },
  ],
  [
    "POWER",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const base = toNumber(asScalar(args[0]));
      const exp = toNumber(asScalar(args[1]));
      if (base === null || exp === null) return makeCellError("#VALUE!");
      const res = base ** exp;
      return Number.isFinite(res) ? res : makeCellError("#NUM!");
    },
  ],
  [
    "SQRT",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      if (n === null) return makeCellError("#VALUE!");
      return n < 0 ? makeCellError("#NUM!") : Math.sqrt(n);
    },
  ],
  [
    "INT",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      return n === null ? makeCellError("#VALUE!") : Math.floor(n);
    },
  ],
  [
    "SIGN",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const n = toNumber(asScalar(args[0]));
      return n === null ? makeCellError("#VALUE!") : Math.sign(n);
    },
  ],

  // --- Logic ---
  [
    "AND",
    (args) => {
      let seen = false;
      for (const arg of args) {
        for (const v of flattenMatrix(arg)) {
          if (isCellError(v)) return v;
          if (v === null) continue;
          const b = toBoolean(v);
          if (b === null) return makeCellError("#VALUE!");
          seen = true;
          if (!b) return false;
        }
      }
      return seen ? true : makeCellError("#VALUE!");
    },
  ],
  [
    "OR",
    (args) => {
      let seen = false;
      for (const arg of args) {
        for (const v of flattenMatrix(arg)) {
          if (isCellError(v)) return v;
          if (v === null) continue;
          const b = toBoolean(v);
          if (b === null) return makeCellError("#VALUE!");
          seen = true;
          if (b) return true;
        }
      }
      return seen ? false : makeCellError("#VALUE!");
    },
  ],
  [
    "NOT",
    (args) => {
      const val = asScalar(args[0]);
      if (isCellError(val)) return val;
      const b = toBoolean(val);
      return b === null ? makeCellError("#VALUE!") : !b;
    },
  ],
  [
    "XOR",
    (args) => {
      let count = 0;
      let seen = false;
      for (const arg of args) {
        for (const v of flattenMatrix(arg)) {
          if (isCellError(v)) return v;
          if (v === null) continue;
          const b = toBoolean(v);
          if (b === null) return makeCellError("#VALUE!");
          seen = true;
          if (b) count++;
        }
      }
      return seen ? count % 2 === 1 : makeCellError("#VALUE!");
    },
  ],
  [
    "ISBLANK",
    (args) => {
      const v = asScalar(args[0]);
      return v === null || v === "";
    },
  ],
  [
    "ISNUMBER",
    (args) => toStrictNumber(asScalar(args[0])) !== null,
  ],
  [
    "ISTEXT",
    (args) => typeof asScalar(args[0]) === "string",
  ],
  [
    "ISERROR",
    (args) => isCellError(asScalar(args[0])),
  ],

  // --- Lookup ---
  [
    "VLOOKUP",
    (args) => {
      if (args.length < 3) return makeCellError("#VALUE!");
      const lookup = asScalar(args[0]);
      if (isCellError(lookup)) return lookup;
      const table = args[1];
      if (!table || !isMatrix(table)) return makeCellError("#VALUE!");
      const colIndex = toNumber(asScalar(args[2]));
      if (colIndex === null || colIndex < 1) return makeCellError("#VALUE!");
      const approx = args[3] !== undefined ? toBoolean(asScalar(args[3])) : true;
      const col = Math.trunc(colIndex) - 1;
      if (table.length === 0 || col >= (table[0]?.length ?? 0)) {
        return makeCellError("#REF!");
      }

      if (!approx) {
        for (const row of table) {
          const key = row[0] ?? null;
          if (!isCellError(key) && compareValues(key, lookup) === 0) {
            return row[col] ?? null;
          }
        }
        return makeCellError("#N/A");
      }

      let bestRow: EvaluatedValue[] | null = null;
      for (const row of table) {
        const key = row[0] ?? null;
        if (isCellError(key)) continue;
        if (compareValues(key, lookup) <= 0) {
          bestRow = row;
        } else {
          break;
        }
      }
      return bestRow ? (bestRow[col] ?? null) : makeCellError("#N/A");
    },
  ],
  [
    "XLOOKUP",
    (args) => {
      if (args.length < 3) return makeCellError("#VALUE!");
      const lookup = asScalar(args[0]);
      if (isCellError(lookup)) return lookup;
      const lookupArr = flattenMatrix(args[1]!);
      const returnArr = flattenMatrix(args[2]!);
      const ifNotFound = args[3] !== undefined ? asScalar(args[3]) : makeCellError("#N/A");
      if (lookupArr.length !== returnArr.length) {
        return makeCellError("#VALUE!");
      }
      for (let i = 0; i < lookupArr.length; i++) {
        const key = lookupArr[i] ?? null;
        if (!isCellError(key) && compareValues(key, lookup) === 0) {
          return returnArr[i] ?? null;
        }
      }
      return ifNotFound;
    },
  ],
  [
    "INDEX",
    (args) => {
      if (args.length < 2) return makeCellError("#VALUE!");
      const range = args[0];
      if (!range || !isMatrix(range)) return makeCellError("#VALUE!");
      const rowNum = toNumber(asScalar(args[1]));
      const colNum = args[2] !== undefined ? toNumber(asScalar(args[2])) : 1;
      if (rowNum === null || colNum === null) return makeCellError("#VALUE!");
      const r = Math.trunc(rowNum) - 1;
      const c = Math.trunc(colNum) - 1;
      if (r < 0 || c < 0 || r >= range.length || c >= (range[r]?.length ?? 0)) {
        return makeCellError("#REF!");
      }
      return range[r]?.[c] ?? null;
    },
  ],
  [
    "MATCH",
    (args) => {
      if (args.length < 2) return makeCellError("#VALUE!");
      const lookup = asScalar(args[0]);
      if (isCellError(lookup)) return lookup;
      const arr = flattenMatrix(args[1]!);
      const matchType = args[2] !== undefined ? toNumber(asScalar(args[2])) : 1;
      if (matchType === null) return makeCellError("#VALUE!");

      if (matchType === 0) {
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i] ?? null;
          if (!isCellError(item) && compareValues(item, lookup) === 0) {
            return i + 1;
          }
        }
        return makeCellError("#N/A");
      }

      if (matchType > 0) {
        let best = -1;
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i] ?? null;
          if (!isCellError(item) && compareValues(item, lookup) <= 0) {
            best = i;
          }
        }
        return best >= 0 ? best + 1 : makeCellError("#N/A");
      }

      let best = -1;
      for (let i = 0; i < arr.length; i++) {
        const item = arr[i] ?? null;
        if (!isCellError(item) && compareValues(item, lookup) >= 0) {
          best = i;
        }
      }
      return best >= 0 ? best + 1 : makeCellError("#N/A");
    },
  ],

  // --- Text ---
  [
    "CONCAT",
    (args) => {
      let out = "";
      for (const arg of args) {
        for (const v of flattenMatrix(arg)) {
          if (isCellError(v)) return v;
          out += toText(v);
        }
      }
      return out;
    },
  ],
  [
    "CONCATENATE",
    (args) => {
      let out = "";
      for (const arg of args) {
        const v = asScalar(arg);
        if (isCellError(v)) return v;
        out += toText(v);
      }
      return out;
    },
  ],
  [
    "TEXTJOIN",
    (args) => {
      if (args.length < 3) return makeCellError("#VALUE!");
      const delimVal = asScalar(args[0]);
      const ignoreEmptyVal = asScalar(args[1]);
      if (isCellError(delimVal)) return delimVal;
      if (isCellError(ignoreEmptyVal)) return ignoreEmptyVal;
      const delim = toText(delimVal);
      const ignoreEmpty = toBoolean(ignoreEmptyVal) ?? true;
      const parts: string[] = [];
      for (let i = 2; i < args.length; i++) {
        for (const v of flattenMatrix(args[i]!)) {
          if (isCellError(v)) return v;
          const t = toText(v);
          if (ignoreEmpty && t === "") continue;
          parts.push(t);
        }
      }
      return parts.join(delim);
    },
  ],
  [
    "LEFT",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const text = toText(asScalar(args[0]));
      const count = args[1] !== undefined ? toNumber(asScalar(args[1])) : 1;
      if (count === null || count < 0) return makeCellError("#VALUE!");
      return text.slice(0, Math.trunc(count));
    },
  ],
  [
    "RIGHT",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const text = toText(asScalar(args[0]));
      const count = args[1] !== undefined ? toNumber(asScalar(args[1])) : 1;
      if (count === null || count < 0) return makeCellError("#VALUE!");
      const n = Math.trunc(count);
      return n === 0 ? "" : text.slice(-n);
    },
  ],
  [
    "MID",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const text = toText(asScalar(args[0]));
      const start = toNumber(asScalar(args[1]));
      const count = toNumber(asScalar(args[2]));
      if (start === null || count === null || start < 1 || count < 0) {
        return makeCellError("#VALUE!");
      }
      return text.slice(Math.trunc(start) - 1, Math.trunc(start) - 1 + Math.trunc(count));
    },
  ],
  [
    "LEN",
    (args) => {
      const v = asScalar(args[0]);
      return isCellError(v) ? v : toText(v).length;
    },
  ],
  [
    "TRIM",
    (args) => {
      const v = asScalar(args[0]);
      return isCellError(v) ? v : toText(v).trim().replace(/\s+/g, " ");
    },
  ],
  [
    "LOWER",
    (args) => {
      const v = asScalar(args[0]);
      return isCellError(v) ? v : toText(v).toLowerCase();
    },
  ],
  [
    "UPPER",
    (args) => {
      const v = asScalar(args[0]);
      return isCellError(v) ? v : toText(v).toUpperCase();
    },
  ],
  [
    "PROPER",
    (args) => {
      const v = asScalar(args[0]);
      if (isCellError(v)) return v;
      return toText(v).replace(
        /\b\w+/g,
        (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
      );
    },
  ],
  [
    "SUBSTITUTE",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const text = toText(asScalar(args[0]));
      const oldText = toText(asScalar(args[1]));
      const newText = toText(asScalar(args[2]));
      if (oldText === "") return text;
      if (args[3] === undefined) {
        return text.split(oldText).join(newText);
      }
      const instance = toNumber(asScalar(args[3]));
      if (instance === null || instance < 1) return makeCellError("#VALUE!");
      const target = Math.trunc(instance);
      let idx = 0;
      let count = 0;
      while ((idx = text.indexOf(oldText, idx)) !== -1) {
        count++;
        if (count === target) {
          return text.slice(0, idx) + newText + text.slice(idx + oldText.length);
        }
        idx += oldText.length;
      }
      return text;
    },
  ],
  [
    "FIND",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const needle = toText(asScalar(args[0]));
      const hay = toText(asScalar(args[1]));
      const start = args[2] !== undefined ? toNumber(asScalar(args[2])) : 1;
      if (start === null || start < 1) return makeCellError("#VALUE!");
      const idx = hay.indexOf(needle, Math.trunc(start) - 1);
      return idx === -1 ? makeCellError("#VALUE!") : idx + 1;
    },
  ],
  [
    "SEARCH",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const needle = toText(asScalar(args[0])).toLowerCase();
      const hay = toText(asScalar(args[1])).toLowerCase();
      const start = args[2] !== undefined ? toNumber(asScalar(args[2])) : 1;
      if (start === null || start < 1) return makeCellError("#VALUE!");
      const idx = hay.indexOf(needle, Math.trunc(start) - 1);
      return idx === -1 ? makeCellError("#VALUE!") : idx + 1;
    },
  ],
  [
    "TEXT",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const val = asScalar(args[0]);
      const fmt = toText(asScalar(args[1]));
      const n = toNumber(val);
      if (n === null) return toText(val);
      if (fmt.includes("%")) {
        const decimals = (fmt.split(".")[1] ?? "").replace(/[^0#]/g, "").length;
        return `${(n * 100).toFixed(decimals)}%`;
      }
      const decimals = (fmt.split(".")[1] ?? "").replace(/[^0#]/g, "").length;
      const formatted = fmt.includes(",")
        ? n.toLocaleString("en-US", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          })
        : n.toFixed(decimals);
      return fmt.startsWith("$") ? `$${formatted}` : formatted;
    },
  ],
  [
    "VALUE",
    (args) => {
      const v = asScalar(args[0]);
      if (isCellError(v)) return v;
      const cleaned = toText(v).replace(/[$,\s]/g, "");
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : makeCellError("#VALUE!");
    },
  ],

  // --- Date ---
  [
    "TODAY",
    () => {
      const now = new Date();
      return formatIsoDate(
        new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())),
      );
    },
  ],
  [
    "NOW",
    () => new Date().toISOString().slice(0, 16).replace("T", " "),
  ],
  [
    "DATE",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const y = toNumber(asScalar(args[0]));
      const m = toNumber(asScalar(args[1]));
      const d = toNumber(asScalar(args[2]));
      if (y === null || m === null || d === null) {
        return makeCellError("#VALUE!");
      }
      return formatIsoDate(new Date(Date.UTC(Math.trunc(y), Math.trunc(m) - 1, Math.trunc(d))));
    },
  ],
  [
    "YEAR",
    (args) => {
      const v = asScalar(args[0]);
      if (isCellError(v)) return v;
      const d = parseDateValue(v);
      return d ? d.getUTCFullYear() : makeCellError("#VALUE!");
    },
  ],
  [
    "MONTH",
    (args) => {
      const v = asScalar(args[0]);
      if (isCellError(v)) return v;
      const d = parseDateValue(v);
      return d ? d.getUTCMonth() + 1 : makeCellError("#VALUE!");
    },
  ],
  [
    "DAY",
    (args) => {
      const v = asScalar(args[0]);
      if (isCellError(v)) return v;
      const d = parseDateValue(v);
      return d ? d.getUTCDate() : makeCellError("#VALUE!");
    },
  ],
  [
    "DAYS",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const end = parseDateValue(asScalar(args[0]));
      const start = parseDateValue(asScalar(args[1]));
      if (!end || !start) return makeCellError("#VALUE!");
      return Math.round((end.getTime() - start.getTime()) / 86_400_000);
    },
  ],
  [
    "DATEDIF",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const start = parseDateValue(asScalar(args[0]));
      const end = parseDateValue(asScalar(args[1]));
      const unit = toText(asScalar(args[2])).toUpperCase();
      if (!start || !end) return makeCellError("#VALUE!");
      if (end.getTime() < start.getTime()) return makeCellError("#NUM!");
      if (unit === "D") {
        return Math.round((end.getTime() - start.getTime()) / 86_400_000);
      }
      if (unit === "M") {
        let months =
          (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
          (end.getUTCMonth() - start.getUTCMonth());
        if (end.getUTCDate() < start.getUTCDate()) months--;
        return months;
      }
      if (unit === "Y") {
        let years = end.getUTCFullYear() - start.getUTCFullYear();
        if (
          end.getUTCMonth() < start.getUTCMonth() ||
          (end.getUTCMonth() === start.getUTCMonth() &&
            end.getUTCDate() < start.getUTCDate())
        ) {
          years--;
        }
        return years;
      }
      return makeCellError("#NUM!");
    },
  ],
  [
    "EDATE",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const start = parseDateValue(asScalar(args[0]));
      const months = toNumber(asScalar(args[1]));
      if (!start || months === null) return makeCellError("#VALUE!");
      const dt = new Date(
        Date.UTC(
          start.getUTCFullYear(),
          start.getUTCMonth() + Math.trunc(months),
          start.getUTCDate(),
        ),
      );
      return formatIsoDate(dt);
    },
  ],
  [
    "EOMONTH",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const start = parseDateValue(asScalar(args[0]));
      const months = toNumber(asScalar(args[1]));
      if (!start || months === null) return makeCellError("#VALUE!");
      const dt = new Date(
        Date.UTC(
          start.getUTCFullYear(),
          start.getUTCMonth() + Math.trunc(months) + 1,
          0,
        ),
      );
      return formatIsoDate(dt);
    },
  ],
  [
    "WEEKDAY",
    (args) => {
      const err = firstError(args);
      if (err) return err;
      const d = parseDateValue(asScalar(args[0]));
      const mode = args[1] !== undefined ? toNumber(asScalar(args[1])) : 1;
      if (!d || mode === null) return makeCellError("#VALUE!");
      const day = d.getUTCDay(); // 0 = Sun
      if (mode === 1) return day + 1; // 1 = Sun .. 7 = Sat
      if (mode === 2) return day === 0 ? 7 : day; // 1 = Mon .. 7 = Sun
      if (mode === 3) return day === 0 ? 6 : day - 1; // 0 = Mon .. 6 = Sun
      return makeCellError("#NUM!");
    },
  ],
]);

export const FUNCTION_CATALOG: FunctionDoc[] = [
  { name: "SUM", signature: "SUM(value1, [value2, ...])", summary: "Add numbers and ranges" },
  { name: "SUMIF", signature: "SUMIF(range, criteria, [sum_range])", summary: "Sum cells matching criteria" },
  { name: "SUMIFS", signature: "SUMIFS(sum_range, range1, criteria1, ...)", summary: "Sum cells matching multiple criteria" },
  { name: "SUMPRODUCT", signature: "SUMPRODUCT(range1, range2, ...)", summary: "Sum of products across ranges" },
  { name: "AVERAGE", signature: "AVERAGE(value1, [value2, ...])", summary: "Arithmetic mean of numbers" },
  { name: "AVERAGEIF", signature: "AVERAGEIF(range, criteria, [avg_range])", summary: "Average cells matching criteria" },
  { name: "COUNT", signature: "COUNT(value1, [value2, ...])", summary: "Count numeric values" },
  { name: "COUNTA", signature: "COUNTA(value1, [value2, ...])", summary: "Count non-empty cells" },
  { name: "COUNTBLANK", signature: "COUNTBLANK(range)", summary: "Count empty cells" },
  { name: "COUNTIF", signature: "COUNTIF(range, criteria)", summary: "Count cells matching criteria" },
  { name: "COUNTIFS", signature: "COUNTIFS(range1, criteria1, ...)", summary: "Count cells matching multiple criteria" },
  { name: "MIN", signature: "MIN(value1, [value2, ...])", summary: "Smallest numeric value" },
  { name: "MAX", signature: "MAX(value1, [value2, ...])", summary: "Largest numeric value" },
  { name: "MEDIAN", signature: "MEDIAN(value1, [value2, ...])", summary: "Median numeric value" },
  { name: "ROUND", signature: "ROUND(number, [digits])", summary: "Round to decimal places" },
  { name: "IF", signature: "IF(condition, if_true, [if_false])", summary: "Return value based on condition" },
  { name: "IFS", signature: "IFS(cond1, val1, [cond2, val2, ...])", summary: "Evaluate multiple conditions" },
  { name: "IFERROR", signature: "IFERROR(value, fallback)", summary: "Return fallback if value is an error" },
  { name: "AND", signature: "AND(cond1, [cond2, ...])", summary: "True if all arguments are true" },
  { name: "OR", signature: "OR(cond1, [cond2, ...])", summary: "True if any argument is true" },
  { name: "VLOOKUP", signature: "VLOOKUP(key, table, col_index, [approx])", summary: "Vertical table lookup" },
  { name: "XLOOKUP", signature: "XLOOKUP(key, lookup_range, return_range, [if_not_found])", summary: "Modern range lookup" },
  { name: "INDEX", signature: "INDEX(range, row, [col])", summary: "Cell value at row and column" },
  { name: "MATCH", signature: "MATCH(key, range, [match_type])", summary: "Position of key in a range" },
  { name: "CONCAT", signature: "CONCAT(value1, [value2, ...])", summary: "Join text values" },
  { name: "TEXTJOIN", signature: "TEXTJOIN(delimiter, ignore_empty, value1, ...)", summary: "Join text with delimiter" },
  { name: "TODAY", signature: "TODAY()", summary: "Current date (YYYY-MM-DD)" },
  { name: "DAYS", signature: "DAYS(end_date, start_date)", summary: "Days between two dates" },
  { name: "FX", signature: "FX(from, to, [amount])", summary: "Convert currency using cached exchange rates" },
];
