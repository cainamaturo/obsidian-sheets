import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const LOCALES_DIR = path.resolve("src/i18n/locales");

// All 73 official Obsidian translation locale codes from obsidianmd/obsidian-translations
export const OBSIDIAN_LOCALES = [
  "af", "am", "ar", "az", "be", "bg", "bn", "ca", "cs", "da", "de", "dv",
  "el", "en", "en-GB", "eo", "es", "eu", "fa", "fi", "fr", "ga", "gl", "he",
  "hi", "hr", "hu", "id", "it", "ja", "ka", "kab", "km", "kn", "ko", "ky",
  "la", "lt", "lv", "ml", "ms", "nan-TW", "ne", "nl", "nn", "no", "oc", "or",
  "pl", "pt", "pt-BR", "ro", "ru", "sa", "si", "sk", "sl", "sq", "sr", "sv",
  "sw", "ta", "te", "th", "tl", "tr", "tt", "uk", "ur", "uz", "vi", "zh",
  "zh-TW",
];

// 35 major active Obsidian UI languages requiring 100% key coverage
export const MAJOR_LOCALES = new Set([
  "en", "en-GB", "pt-BR", "pt", "es", "fr", "de", "it", "nl", "pl", "ru",
  "uk", "ja", "ko", "zh", "zh-TW", "ar", "he", "tr", "vi", "th", "id", "ms",
  "hi", "bn", "fa", "el", "sv", "no", "da", "fi", "cs", "hu", "ro", "ca",
]);

function extractPlaceholders(str) {
  const matches = str.match(/\{\{[^}]+\}\}/g) ?? [];
  return [...new Set(matches)].sort().join(",");
}

const errors = [];

const enPath = path.join(LOCALES_DIR, "en.json");
if (!existsSync(enPath)) {
  console.error("ERROR: src/i18n/locales/en.json is missing.");
  process.exit(1);
}

const en = JSON.parse(readFileSync(enPath, "utf8"));
const enKeys = Object.keys(en);
const enKeySet = new Set(enKeys);
const enPlaceholders = new Map(enKeys.map((k) => [k, extractPlaceholders(en[k])]));

// Validate _meta.json covers all 73 Obsidian locales
const metaPath = path.join(LOCALES_DIR, "_meta.json");
if (!existsSync(metaPath)) {
  errors.push("Missing src/i18n/locales/_meta.json");
} else {
  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  for (const code of OBSIDIAN_LOCALES) {
    if (!Array.isArray(meta[code]) || meta[code].length !== 6) {
      errors.push(`_meta.json missing or malformed entry for locale "${code}"`);
    }
  }
}

// Validate _formulas.json is valid JSON
const formulasPath = path.join(LOCALES_DIR, "_formulas.json");
if (!existsSync(formulasPath)) {
  errors.push("Missing src/i18n/locales/_formulas.json");
} else {
  try {
    JSON.parse(readFileSync(formulasPath, "utf8"));
  } catch (err) {
    errors.push(`Invalid JSON in _formulas.json: ${err.message}`);
  }
}

// Check all 73 locale files exist and are valid
for (const code of OBSIDIAN_LOCALES) {
  const filePath = path.join(LOCALES_DIR, `${code}.json`);
  if (!existsSync(filePath)) {
    errors.push(`Missing locale file: ${code}.json`);
    continue;
  }

  let data;
  try {
    data = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    errors.push(`Invalid JSON in ${code}.json: ${err.message}`);
    continue;
  }

  const keys = Object.keys(data);

  // Check for stale / unknown keys
  for (const k of keys) {
    if (!enKeySet.has(k)) {
      errors.push(`${code}.json contains unknown key "${k}"`);
      continue;
    }
    if (typeof data[k] !== "string" || data[k].trim() === "") {
      errors.push(`${code}.json has empty or non-string value for "${k}"`);
      continue;
    }
    const expectedPh = enPlaceholders.get(k);
    const actualPh = extractPlaceholders(data[k]);
    if (expectedPh !== actualPh) {
      errors.push(
        `${code}.json placeholder mismatch for "${k}": expected [${expectedPh}], got [${actualPh}]`,
      );
    }
  }

  // Enforce 100% key coverage on major active Obsidian languages
  if (MAJOR_LOCALES.has(code)) {
    const missing = enKeys.filter((k) => !(k in data));
    if (missing.length > 0) {
      errors.push(
        `${code}.json (major locale) is missing ${missing.length} key(s): ${missing.slice(0, 5).join(", ")}`,
      );
    }
  }
}

// Check no unexpected JSON files outside the 73 official Obsidian codes
const actualFiles = readdirSync(LOCALES_DIR).filter(
  (f) => f.endsWith(".json") && !f.startsWith("_"),
);
const officialSet = new Set(OBSIDIAN_LOCALES);
for (const f of actualFiles) {
  const code = f.slice(0, -5);
  if (!officialSet.has(code)) {
    errors.push(`Unexpected locale file "${f}" not in official Obsidian locale registry.`);
  }
}

if (errors.length > 0) {
  console.error("i18n guardrail check failed:\n");
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `i18n check passed (${OBSIDIAN_LOCALES.length} Obsidian locales registered, ${MAJOR_LOCALES.size} full languages × ${enKeys.length} keys verified).`,
);
