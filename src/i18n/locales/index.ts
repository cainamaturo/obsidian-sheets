import ar from "./ar.json";
import bn from "./bn.json";
import ca from "./ca.json";
import cs from "./cs.json";
import da from "./da.json";
import de from "./de.json";
import el from "./el.json";
import enGB from "./en-GB.json";
import en from "./en.json";
import es from "./es.json";
import fa from "./fa.json";
import fi from "./fi.json";
import fr from "./fr.json";
import he from "./he.json";
import hi from "./hi.json";
import hu from "./hu.json";
import id from "./id.json";
import it from "./it.json";
import ja from "./ja.json";
import ko from "./ko.json";
import ms from "./ms.json";
import nl from "./nl.json";
import no from "./no.json";
import pl from "./pl.json";
import ptBR from "./pt-BR.json";
import pt from "./pt.json";
import ro from "./ro.json";
import ru from "./ru.json";
import sv from "./sv.json";
import th from "./th.json";
import tr from "./tr.json";
import uk from "./uk.json";
import vi from "./vi.json";
import zhTW from "./zh-TW.json";
import zh from "./zh.json";
import formulaAliasesJson from "./_formulas.json";
import localeMetaJson from "./_meta.json";

export type TranslationKey = keyof typeof en;

export type LocaleMetaTuple = readonly [
  currency: string,
  decimals: number,
  csvDelimiter: "," | ";",
  decimalSep: "." | ",",
  thousandsSep: string,
  argSep: "," | ";",
];

export const SUPPORTED_LOCALES: readonly string[] = [
  "af", "am", "ar", "az", "be", "bg", "bn", "ca", "cs", "da", "de", "dv",
  "el", "en", "en-GB", "eo", "es", "eu", "fa", "fi", "fr", "ga", "gl", "he",
  "hi", "hr", "hu", "id", "it", "ja", "ka", "kab", "km", "kn", "ko", "ky",
  "la", "lt", "lv", "ml", "ms", "nan-TW", "ne", "nl", "nn", "no", "oc", "or",
  "pl", "pt", "pt-BR", "ro", "ru", "sa", "si", "sk", "sl", "sq", "sr", "sv",
  "sw", "ta", "te", "th", "tl", "tr", "tt", "uk", "ur", "uz", "vi", "zh",
  "zh-TW",
];

export const EN_MESSAGES: Record<TranslationKey, string> = en;

const TABLES: Record<string, Partial<Record<TranslationKey, string>>> = {
  ar,
  bn,
  ca,
  cs,
  da,
  de,
  el,
  en,
  "en-gb": enGB,
  es,
  fa,
  fi,
  fr,
  he,
  hi,
  hu,
  id,
  it,
  ja,
  ko,
  ms,
  nl,
  no,
  pl,
  pt,
  "pt-br": ptBR,
  ro,
  ru,
  sv,
  th,
  tr,
  uk,
  vi,
  zh,
  "zh-tw": zhTW,
};

export function getLocaleMessage(
  locale: string,
  key: TranslationKey,
): string | undefined {
  return TABLES[locale.toLowerCase()]?.[key];
}

function parseLocaleMetaMap(
  raw: Record<string, (string | number)[]>,
): Record<string, LocaleMetaTuple> {
  const out: Record<string, LocaleMetaTuple> = {};
  for (const [code, entry] of Object.entries(raw)) {
    const [currency, decimals, csvDelim, decSep, thousandsSep, argSep] = entry;
    if (
      typeof currency === "string" &&
      typeof decimals === "number" &&
      (csvDelim === "," || csvDelim === ";") &&
      (decSep === "." || decSep === ",") &&
      typeof thousandsSep === "string" &&
      (argSep === "," || argSep === ";")
    ) {
      out[code] = [currency, decimals, csvDelim, decSep, thousandsSep, argSep];
    }
  }
  return out;
}

export const LOCALE_META_RAW: Record<string, LocaleMetaTuple> =
  parseLocaleMetaMap(localeMetaJson);

export const FORMULA_ALIASES_RAW: Record<string, Record<string, string>> =
  formulaAliasesJson;
