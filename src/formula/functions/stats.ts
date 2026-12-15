import {
  isCellError,
  makeCellError,
  type EvaluatedValue,
} from "../../model/types";
import {
  asScalar,
  buildCriteriaMatcher,
  collectNumericArgs,
  flattenMatrix,
  type FormulaFn,
} from "./helpers";

export const STATS_FUNCTIONS: Array<[string, FormulaFn]> = [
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
];
