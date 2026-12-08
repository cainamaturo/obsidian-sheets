import {
  EN_MESSAGES,
  getLocaleMessage,
  SUPPORTED_LOCALES,
  type TranslationKey,
} from "./locales/index";

export { SUPPORTED_LOCALES, type TranslationKey };

let activeLocale = "en";
let customOverrides: Partial<Record<TranslationKey, string>> | null = null;

/**
 * Normalizes Obsidian language tags and BCP-47 locales into an ordered
 * fallback chain ending with "en".
 * Example: "pt-BR" -> ["pt-br", "pt", "en"]
 *          "nn"    -> ["nn", "no", "en"]
 *          "nan-TW"-> ["nan-tw", "zh-tw", "zh", "en"]
 */
export function getLocaleFallbackChain(locale: string): string[] {
  const norm = locale.trim().replace(/_/g, "-").toLowerCase();
  const chain: string[] = [];
  const push = (tag: string): void => {
    if (tag && !chain.includes(tag)) chain.push(tag);
  };

  if (norm) {
    push(norm);
    // Common regional / script mappings
    if (norm === "zh-cn" || norm === "zh-hans" || norm === "zh-sg") {
      push("zh");
    } else if (norm === "zh-hant" || norm === "zh-hk" || norm === "zh-mo" || norm === "nan-tw") {
      push("zh-tw");
      push("zh");
    } else if (norm === "nn" || norm === "nb" || norm === "nb-no" || norm === "nn-no") {
      push("no");
    } else {
      const dashIdx = norm.indexOf("-");
      if (dashIdx > 0) {
        push(norm.slice(0, dashIdx));
      }
    }
  }

  push("en");
  return chain;
}

export function setActiveLocale(locale: string): void {
  activeLocale = locale.trim() || "en";
}

export function getActiveLocale(): string {
  return activeLocale;
}

/**
 * Optional runtime override dictionary loaded from
 * `<configDir>/plugins/sheets/locales/<lang>.json`.
 */
export function setCustomLocaleOverrides(
  overrides: Record<string, string> | null,
): void {
  customOverrides = overrides;
}

export function t(
  key: TranslationKey,
  vars?: Record<string, string | number>,
  localeOverride?: string,
): string {
  let template: string | undefined;

  if (!localeOverride && customOverrides && typeof customOverrides[key] === "string") {
    template = customOverrides[key];
  }

  if (template === undefined) {
    const chain = getLocaleFallbackChain(localeOverride ?? activeLocale);
    for (const loc of chain) {
      const msg = getLocaleMessage(loc, key);
      if (msg !== undefined) {
        template = msg;
        break;
      }
    }
  }

  let result = template ?? EN_MESSAGES[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      result = result.split(`{{${k}}}`).join(String(v));
    }
  }
  return result;
}
