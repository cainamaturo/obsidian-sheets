import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const LOCALES_DIR = path.resolve("src/i18n/locales");

const OBSIDIAN_LOCALES = [
  "af", "am", "ar", "az", "be", "bg", "bn", "ca", "cs", "da", "de", "dv",
  "el", "en", "en-GB", "eo", "es", "eu", "fa", "fi", "fr", "ga", "gl", "he",
  "hi", "hr", "hu", "id", "it", "ja", "ka", "kab", "km", "kn", "ko", "ky",
  "la", "lt", "lv", "ml", "ms", "nan-TW", "ne", "nl", "nn", "no", "oc", "or",
  "pl", "pt", "pt-BR", "ro", "ru", "sa", "si", "sk", "sl", "sq", "sr", "sv",
  "sw", "ta", "te", "th", "tl", "tr", "tt", "uk", "ur", "uz", "vi", "zh",
  "zh-TW",
];

const prune = process.argv.includes("--prune");
const scaffoldMissing = process.argv.includes("--scaffold");

const en = JSON.parse(readFileSync(path.join(LOCALES_DIR, "en.json"), "utf8"));
const enKeys = Object.keys(en);
const enKeySet = new Set(enKeys);

let created = 0;
let updated = 0;
let fullCount = 0;

for (const code of OBSIDIAN_LOCALES) {
  const filePath = path.join(LOCALES_DIR, `${code}.json`);
  if (!existsSync(filePath)) {
    writeFileSync(filePath, "{}\n", "utf8");
    created++;
    continue;
  }

  const data = JSON.parse(readFileSync(filePath, "utf8"));
  let changed = false;

  if (prune) {
    for (const k of Object.keys(data)) {
      if (!enKeySet.has(k)) {
        delete data[k];
        changed = true;
      }
    }
  }

  if (scaffoldMissing && Object.keys(data).length > 0 && code !== "en") {
    for (const k of enKeys) {
      if (!(k in data)) {
        data[k] = en[k];
        changed = true;
      }
    }
  }

  if (changed) {
    const ordered = {};
    for (const k of enKeys) {
      if (k in data) ordered[k] = data[k];
    }
    writeFileSync(filePath, `${JSON.stringify(ordered, null, 2)}\n`, "utf8");
    updated++;
  }

  if (Object.keys(data).length === enKeys.length) {
    fullCount++;
  }
}

console.log(
  `i18n sync complete: ${OBSIDIAN_LOCALES.length} locales (${fullCount} full, ${created} created, ${updated} updated).`,
);
