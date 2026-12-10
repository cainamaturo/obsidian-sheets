import type { CellFormat, CellPrimitive } from "../model/types";

export interface ParsedCellInput {
  v?: CellPrimitive;
  f?: string;
  inferredFormat?: CellFormat;
}

export interface ParseInputOptions {
  decimalSep?: "." | ",";
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PERCENT_RE = /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*%$/;
const PERCENT_COMMA_RE = /^([+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?)\s*%$/;
const PLAIN_NUMBER_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
const PLAIN_COMMA_NUMBER_RE = /^[+-]?(?:\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+,\d+)$/;

interface CurrencyPattern {
  code: string;
  re: RegExp;
  decimalComma?: boolean;
}

const CURRENCY_PATTERNS: CurrencyPattern[] = [
  // BRL: R$ 84,50 or -R$ 1.234,56 or R$ 84.50
  {
    code: "BRL",
    re: /^([+-]?)\s*R\$\s*(\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2}|\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$/,
    decimalComma: true,
  },
  // USD: $42.50 or -$1,200.00
  {
    code: "USD",
    re: /^([+-]?)\s*\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$/,
  },
  // EUR: €42.50 or €42,50
  {
    code: "EUR",
    re: /^([+-]?)\s*€\s*(\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2}|\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$/,
    decimalComma: true,
  },
  // GBP: £42.50
  {
    code: "GBP",
    re: /^([+-]?)\s*£\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$/,
  },
];

export function parseCellInput(
  raw: string,
  opts?: ParseInputOptions,
): ParsedCellInput {
  if (raw === "") return {};

  // Explicit text escape with leading single quote
  if (raw.startsWith("'")) {
    return { v: raw.slice(1) };
  }

  const trimmed = raw.trim();
  if (trimmed === "") return {};

  // Formula
  if (trimmed.startsWith("=")) {
    return { f: trimmed };
  }

  // Booleans
  const upper = trimmed.toUpperCase();
  if (upper === "TRUE") return { v: true };
  if (upper === "FALSE") return { v: false };

  // ISO Date (YYYY-MM-DD)
  const dateMatch = ISO_DATE_RE.exec(trimmed);
  if (dateMatch) {
    const y = Number.parseInt(dateMatch[1]!, 10);
    const m = Number.parseInt(dateMatch[2]!, 10);
    const d = Number.parseInt(dateMatch[3]!, 10);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    ) {
      return { v: trimmed, inferredFormat: { type: "date" } };
    }
  }

  // Percentage (e.g. 15% -> 0.15, or 15,5% in decimal-comma locales)
  if (opts?.decimalSep === ",") {
    const pctComma = PERCENT_COMMA_RE.exec(trimmed);
    if (pctComma && trimmed.includes(",")) {
      const normalized = pctComma[1]!.replace(/\./g, "").replace(",", ".");
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) {
        const decPart = normalized.split(".")[1];
        return {
          v: parsed / 100,
          inferredFormat: {
            type: "percent",
            decimals: decPart ? Math.min(decPart.length, 4) : 0,
          },
        };
      }
    }
  }
  const pctMatch = PERCENT_RE.exec(trimmed);
  if (pctMatch) {
    const numStr = pctMatch[1]!.replace(/,/g, "");
    const parsed = Number(numStr);
    if (Number.isFinite(parsed)) {
      const decPart = numStr.split(".")[1];
      return {
        v: parsed / 100,
        inferredFormat: {
          type: "percent",
          decimals: decPart ? Math.min(decPart.length, 4) : 0,
        },
      };
    }
  }

  // Currency symbols
  for (const pat of CURRENCY_PATTERNS) {
    const m = pat.re.exec(trimmed);
    if (!m) continue;
    const sign = m[1] === "-" ? -1 : 1;
    let body = m[2]!;
    if (pat.decimalComma && body.includes(",")) {
      body = body.replace(/\./g, "").replace(",", ".");
    } else {
      body = body.replace(/,/g, "");
    }
    const num = Number(body);
    if (Number.isFinite(num)) {
      return {
        v: sign * num,
        inferredFormat: { type: "currency", currency: pat.code, decimals: 2 },
      };
    }
  }

  // Locale decimal-comma plain numbers (e.g. "84,50" or "1.234,56")
  if (opts?.decimalSep === "," && PLAIN_COMMA_NUMBER_RE.test(trimmed)) {
    const unsigned = trimmed.replace(/^[+-]/, "");
    if (!(unsigned.length > 1 && unsigned.startsWith("0") && !unsigned.startsWith("0,"))) {
      const num = Number(trimmed.replace(/\./g, "").replace(",", "."));
      if (Number.isFinite(num)) {
        return { v: num };
      }
    }
  }

  // Plain numbers (preserve leading-zero strings like "00123" as text)
  if (PLAIN_NUMBER_RE.test(trimmed)) {
    const unsigned = trimmed.replace(/^[+-]/, "");
    if (!(unsigned.length > 1 && unsigned.startsWith("0") && !unsigned.startsWith("0."))) {
      const num = Number(trimmed.replace(/,/g, ""));
      if (Number.isFinite(num)) {
        return { v: num };
      }
    }
  }

  return { v: raw };
}
