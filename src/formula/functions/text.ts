import { isCellError, makeCellError } from "../../model/types";
import {
  asScalar,
  firstError,
  flattenMatrix,
  toBoolean,
  toNumber,
  toText,
  type FormulaFn,
} from "./helpers";

export const TEXT_FUNCTIONS: Array<[string, FormulaFn]> = [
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
];
