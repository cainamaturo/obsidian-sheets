import { LOCALE_META_RAW, type LocaleMetaTuple } from "./locales/index";

export interface LocaleMeta {
  currency: string;
  decimals: number;
  csvDelimiter: "," | ";";
  decimalSep: "." | ",";
  thousandsSep: string;
  argSep: "," | ";";
}

const DEFAULT_META: LocaleMeta = {
  currency: "USD",
  decimals: 2,
  csvDelimiter: ",",
  decimalSep: ".",
  thousandsSep: ",",
  argSep: ",",
};

// Pre-index lowercase keys once for fast case-insensitive BPC-47 lookup
const META_BY_LOWER = new Map<string, LocaleMetaTuple>();
for (const [k, v] of Object.entries(LOCALE_META_RAW)) {
  META_BY_LOWER.set(k.toLowerCase(), v);
}

function tupleToMeta(tuple: LocaleMetaTuple): LocaleMeta {
  return {
    currency: tuple[0],
    decimals: tuple[1],
    csvDelimiter: tuple[2],
    decimalSep: tuple[3],
    thousandsSep: tuple[4],
    argSep: tuple[5],
  };
}

/**
 * Resolves currency, decimal/thousands separators, CSV delimiter, and formula
 * argument separator for any Obsidian language code or BCP-47 locale tag.
 */
export function getLocaleMeta(locale: string): LocaleMeta {
  const norm = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!norm) return DEFAULT_META;

  const exact = META_BY_LOWER.get(norm);
  if (exact) return tupleToMeta(exact);

  // Common BCP-47 script/region aliases
  if (norm === "zh-cn" || norm === "zh-hans" || norm === "zh-sg") {
    const zh = META_BY_LOWER.get("zh");
    if (zh) return tupleToMeta(zh);
  }
  if (norm === "zh-hant" || norm === "zh-hk" || norm === "zh-mo") {
    const zhTw = META_BY_LOWER.get("zh-tw");
    if (zhTw) return tupleToMeta(zhTw);
  }
  if (norm === "nb" || norm === "nb-no") {
    const no = META_BY_LOWER.get("no");
    if (no) return tupleToMeta(no);
  }

  const base = norm.split("-")[0] ?? "";
  const baseTuple = META_BY_LOWER.get(base);
  if (baseTuple) return tupleToMeta(baseTuple);

  return DEFAULT_META;
}
