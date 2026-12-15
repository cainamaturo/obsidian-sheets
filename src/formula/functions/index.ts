import { DATE_FUNCTIONS } from "./date";
import type { FormulaFn } from "./helpers";
import { LOGICAL_FUNCTIONS } from "./logical";
import { LOOKUP_FUNCTIONS } from "./lookup";
import { MATH_FUNCTIONS } from "./math";
import { STATS_FUNCTIONS } from "./stats";
import { TEXT_FUNCTIONS } from "./text";

export {
  asScalar,
  compareValues,
  isMatrix,
  toBoolean,
  toNumber,
  toStrictNumber,
  toText,
  type FormulaArg,
  type FormulaFn,
  type FunctionDoc,
} from "./helpers";
export { FUNCTION_CATALOG } from "./catalog";

export const BUILTIN_FUNCTIONS = new Map<string, FormulaFn>([
  ...MATH_FUNCTIONS,
  ...STATS_FUNCTIONS,
  ...LOGICAL_FUNCTIONS,
  ...LOOKUP_FUNCTIONS,
  ...TEXT_FUNCTIONS,
  ...DATE_FUNCTIONS,
]);
