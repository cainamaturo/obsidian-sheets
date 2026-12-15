import { isCellError, makeCellError } from "../../model/types";
import {
  asScalar,
  collectNumericArgs,
  firstError,
  flattenMatrix,
  toNumber,
  type FormulaFn,
} from "./helpers";

export const MATH_FUNCTIONS: Array<[string, FormulaFn]> = [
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
];
