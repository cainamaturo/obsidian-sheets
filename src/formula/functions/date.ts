import { isCellError, makeCellError } from "../../model/types";
import {
  asScalar,
  firstError,
  formatIsoDate,
  parseDateValue,
  toNumber,
  toText,
  type FormulaFn,
} from "./helpers";

export const DATE_FUNCTIONS: Array<[string, FormulaFn]> = [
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
];
