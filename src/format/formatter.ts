import {
  isCellError,
  type CellAlign,
  type CellFormat,
  type CellStyle,
  type ColumnMeta,
  type EvaluatedValue,
} from "../model/types";

export interface CustomCurrencyDef {
  code: string;
  symbol: string;
  name: string;
  decimals: number;
  position: "prefix" | "suffix";
  space: boolean;
  decimalSep?: "." | ",";
  thousandsSep?: "," | "." | " " | "";
}

export interface FormatOptions {
  locale?: string;
  defaultCurrency?: string;
  defaultDecimals?: number;
  customCurrencies?: CustomCurrencyDef[];
}

const numberFmtCache = new Map<string, Intl.NumberFormat>();
const dateFmtCache = new Map<string, Intl.DateTimeFormat>();

function getNumberFormatter(
  locale: string | undefined,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = `${locale ?? "sys"}|${JSON.stringify(options)}`;
  let fmt = numberFmtCache.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(locale || undefined, options);
    } catch {
      fmt = new Intl.NumberFormat(undefined, {
        ...options,
        style: options.style === "currency" ? "decimal" : options.style,
        currency: undefined,
      });
    }
    if (numberFmtCache.size > 200) numberFmtCache.clear();
    numberFmtCache.set(key, fmt);
  }
  return fmt;
}

function getDateFormatter(locale: string | undefined): Intl.DateTimeFormat {
  const key = locale ?? "sys";
  let fmt = dateFmtCache.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat(locale || undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
    } catch {
      fmt = new Intl.DateTimeFormat(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
    }
    if (dateFmtCache.size > 50) dateFmtCache.clear();
    dateFmtCache.set(key, fmt);
  }
  return fmt;
}

export function resolveEffectiveFormat(
  cellStyle?: CellStyle,
  colMeta?: ColumnMeta,
): CellFormat | undefined {
  return cellStyle?.format ?? colMeta?.format;
}

export function resolveEffectiveAlign(
  value: EvaluatedValue,
  cellStyle?: CellStyle,
  colMeta?: ColumnMeta,
): CellAlign {
  if (cellStyle?.align) return cellStyle.align;
  if (colMeta?.align) return colMeta.align;
  if (typeof value === "number") return "right";
  if (typeof value === "boolean") return "center";
  return "left";
}

export function formatCellValue(
  value: EvaluatedValue,
  format?: CellFormat,
  options?: FormatOptions,
): string {
  if (value === null) return "";
  if (isCellError(value)) return value.code;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";

  const fmtType = format?.type ?? "auto";
  const locale = options?.locale?.trim() || undefined;

  if (fmtType === "text") {
    return String(value);
  }

  if (fmtType === "date") {
    if (typeof value === "string") {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
      if (m) {
        const dt = new Date(
          Date.UTC(
            Number.parseInt(m[1]!, 10),
            Number.parseInt(m[2]!, 10) - 1,
            Number.parseInt(m[3]!, 10),
          ),
        );
        if (!Number.isNaN(dt.getTime())) {
          return getDateFormatter(locale).format(dt);
        }
      }
    }
    return String(value);
  }

  if (typeof value === "string") {
    return value;
  }

  if (!Number.isFinite(value)) {
    return "#NUM!";
  }

  // Avoid displaying "-0" or "-0.00"
  const normalized = Object.is(value, -0) || Math.abs(value) < 1e-12 ? 0 : value;
  const useGrouping = format?.thousands ?? true;

  if (fmtType === "currency") {
    const currency = (
      format?.currency ??
      options?.defaultCurrency ??
      "USD"
    ).toUpperCase();
    const decimals = format?.decimals ?? options?.defaultDecimals ?? 2;
    const custom = options?.customCurrencies?.find(
      (c) => c.code.toUpperCase() === currency,
    );
    if (custom) {
      return formatCustomCurrency(
        normalized,
        custom,
        format?.decimals ?? custom.decimals,
        useGrouping,
      );
    }
    return getNumberFormatter(locale, {
      style: "currency",
      currency,
      useGrouping,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(normalized);
  }

  if (fmtType === "percent") {
    const decimals = format?.decimals ?? 1;
    return getNumberFormatter(locale, {
      style: "percent",
      useGrouping,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(normalized);
  }

  if (fmtType === "number") {
    const decimals = format?.decimals ?? options?.defaultDecimals ?? 2;
    return getNumberFormatter(locale, {
      style: "decimal",
      useGrouping,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(normalized);
  }

  // Auto number formatting: clean precision without trailing zeros
  const decimals = format?.decimals;
  if (decimals !== undefined) {
    return getNumberFormatter(locale, {
      style: "decimal",
      useGrouping,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(normalized);
  }

  return getNumberFormatter(locale, {
    style: "decimal",
    useGrouping,
    maximumFractionDigits: 6,
  }).format(normalized);
}

function formatCustomCurrency(
  value: number,
  def: CustomCurrencyDef,
  decimals: number,
  useGrouping: boolean,
): string {
  const neg = value < 0;
  const abs = Math.abs(value);
  const fixed = abs.toFixed(Math.max(0, Math.min(8, decimals)));
  const [intPart = "0", fracPart] = fixed.split(".");
  const sep = def.thousandsSep ?? ",";
  const dec = def.decimalSep ?? ".";
  const grouped =
    useGrouping && sep
      ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep)
      : intPart;
  const numStr = fracPart !== undefined ? `${grouped}${dec}${fracPart}` : grouped;
  const gap = def.space ? " " : "";
  const body =
    def.position === "suffix"
      ? `${numStr}${gap}${def.symbol}`
      : `${def.symbol}${gap}${numStr}`;
  return neg ? `-${body}` : body;
}
