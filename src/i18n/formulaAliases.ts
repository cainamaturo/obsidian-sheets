import { FUNCTION_CATALOG, type FunctionDoc } from "../formula/functions";
import { getLocaleMeta } from "./localeMeta";
import { FORMULA_ALIASES_RAW } from "./locales/index";

interface AliasMaps {
  toLocal: Map<string, string>;
  toCanonical: Map<string, string>;
}

const mapCache = new Map<string, AliasMaps | null>();

function stripDiacritics(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function getAliasMaps(locale: string): AliasMaps | null {
  const norm = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!norm || norm === "en" || norm.startsWith("en-")) return null;
  const base = norm.split("-")[0] ?? "";
  const lookupKey = FORMULA_ALIASES_RAW[norm] ? norm : base;
  if (mapCache.has(lookupKey)) {
    return mapCache.get(lookupKey) ?? null;
  }

  const raw = FORMULA_ALIASES_RAW[lookupKey];
  if (!raw) {
    mapCache.set(lookupKey, null);
    return null;
  }

  const toLocal = new Map<string, string>();
  const toCanonical = new Map<string, string>();
  for (const [enName, localName] of Object.entries(raw)) {
    const enUpper = enName.toUpperCase();
    const locUpper = localName.toUpperCase();
    toLocal.set(enUpper, locUpper);
    toCanonical.set(locUpper, enUpper);
    // Also accept accent-free typing (e.g. MEDIA -> AVERAGE, NAO -> NOT)
    const stripped = stripDiacritics(locUpper);
    if (!toCanonical.has(stripped)) {
      toCanonical.set(stripped, enUpper);
    }
  }

  const maps: AliasMaps = { toLocal, toCanonical };
  mapCache.set(lookupKey, maps);
  return maps;
}

const UNICODE_LETTER_RE = /\p{L}/u;

function isFnNameStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || ch === "_") {
    return true;
  }
  return code > 127 && UNICODE_LETTER_RE.test(ch);
}

function isFnNamePart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return true;
  return ch === "." || isFnNameStart(ch);
}

function peekNextNonSpace(str: string, from: number): string | undefined {
  let i = from;
  while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
  return str[i];
}

function transformFormula(
  formula: string,
  mapName: (upper: string) => string | undefined,
  fromSep: "," | ";",
  toSep: "," | ";",
): string {
  const trimmed = formula.trimStart();
  if (!trimmed.startsWith("=")) return formula;

  let out = "";
  let i = 0;
  const len = formula.length;

  while (i < len) {
    const ch = formula[i]!;

    // Preserve string literals "..." verbatim
    if (ch === '"') {
      const start = i;
      i++;
      while (i < len) {
        if (formula[i] === '"') {
          if (i + 1 < len && formula[i + 1] === '"') {
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          i++;
        }
      }
      out += formula.slice(start, i);
      continue;
    }

    // Preserve quoted sheet names '...' verbatim
    if (ch === "'") {
      const start = i;
      i++;
      while (i < len) {
        if (formula[i] === "'") {
          if (i + 1 < len && formula[i + 1] === "'") {
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          i++;
        }
      }
      out += formula.slice(start, i);
      continue;
    }

    // Argument separator conversion outside strings
    if (fromSep !== toSep && ch === fromSep) {
      out += toSep;
      i++;
      continue;
    }

    // Identifier immediately followed by '(' => function call
    if (isFnNameStart(ch)) {
      const start = i;
      i++;
      while (i < len && isFnNamePart(formula[i]!)) {
        i++;
      }
      const raw = formula.slice(start, i);
      if (peekNextNonSpace(formula, i) === "(") {
        const mapped = mapName(raw.toUpperCase());
        out += mapped ?? raw;
      } else {
        out += raw;
      }
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Translates a canonical English formula (`=SUM(A1:A5)`) into the localized
 * display form (`=SOMA(A1:A5)` / `=SE(A1>0; 1; 0)`) for the active locale.
 */
export function localizeFormula(formula: string, locale: string): string {
  const maps = getAliasMaps(locale);
  const argSep = getLocaleMeta(locale).argSep;
  if (!maps && argSep === ",") return formula;
  return transformFormula(
    formula,
    (upper) => maps?.toLocal.get(upper),
    ",",
    argSep,
  );
}

/**
 * Normalizes a localized (or English) formula input into canonical English
 * (`=SOMA(A1:A5)` or `=SE(A1>0; 1; 0)` -> `=SUM(A1:A5)` / `=IF(A1>0, 1, 0)`)
 * before saving to `.sheet` JSON.
 */
export function canonicalizeFormula(formula: string, locale: string): string {
  const maps = getAliasMaps(locale);
  return transformFormula(
    formula,
    (upper) =>
      maps?.toCanonical.get(upper) ??
      maps?.toCanonical.get(stripDiacritics(upper)),
    ";",
    ",",
  );
}

export function getLocalizedFunctionName(
  canonicalName: string,
  locale: string,
  localizedEnabled: boolean,
): string {
  const upper = canonicalName.toUpperCase();
  if (!localizedEnabled) return upper;
  return getAliasMaps(locale)?.toLocal.get(upper) ?? upper;
}

export function getLocalizedFunctionCatalog(
  locale: string,
  localizedEnabled: boolean,
): FunctionDoc[] {
  if (!localizedEnabled) return FUNCTION_CATALOG;
  const maps = getAliasMaps(locale);
  const argSep = getLocaleMeta(locale).argSep;
  if (!maps && argSep === ",") return FUNCTION_CATALOG;

  return FUNCTION_CATALOG.map((doc) => {
    const localName = maps?.toLocal.get(doc.name) ?? doc.name;
    let sig = doc.signature.replace(doc.name, localName);
    if (argSep === ";") {
      sig = sig.replace(/,/g, ";");
    }
    return {
      name: localName,
      signature: sig,
      summary: doc.summary,
    };
  });
}
