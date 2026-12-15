import { isCellError, makeCellError } from "../../model/types";
import {
  asScalar,
  flattenMatrix,
  toBoolean,
  toStrictNumber,
  type FormulaFn,
} from "./helpers";

export const LOGICAL_FUNCTIONS: Array<[string, FormulaFn]> = [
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
];
