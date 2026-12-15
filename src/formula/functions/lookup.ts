import {
  isCellError,
  makeCellError,
  type EvaluatedValue,
} from "../../model/types";
import {
  asScalar,
  compareValues,
  flattenMatrix,
  isMatrix,
  toBoolean,
  toNumber,
  type FormulaFn,
} from "./helpers";

export const LOOKUP_FUNCTIONS: Array<[string, FormulaFn]> = [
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
];
