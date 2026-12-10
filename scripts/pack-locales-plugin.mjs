import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "fflate";

/**
 * Compact build-time locale packer for esbuild.
 * Replaces `src/i18n/locales/index.ts` with:
 * - Uncompressed inline English (`en`) for zero-cost default startup.
 * - Deflate-compressed key-indexed arrays for all other Obsidian locales + formula aliases,
 *   lazily inflated once via `fflate.inflateSync` when a non-English locale is active.
 */
export function createPackLocalesPlugin() {
  return {
    name: "pack-locales",
    setup(build) {
      build.onLoad({ filter: /src[\\/]i18n[\\/]locales[\\/]index\.ts$/ }, (args) => {
        const dir = path.dirname(args.path);
        const en = JSON.parse(readFileSync(path.join(dir, "en.json"), "utf8"));
        const keys = Object.keys(en);
        const keyIndex = {};
        const enValues = [];
        for (let i = 0; i < keys.length; i++) {
          keyIndex[keys[i]] = i;
          enValues.push(en[keys[i]]);
        }

        const files = readdirSync(dir)
          .filter((f) => f.endsWith(".json") && !f.startsWith("_"))
          .sort();

        const supported = [];
        const packedTables = {};

        for (const file of files) {
          const code = file.slice(0, -5);
          supported.push(code);
          if (code === "en") continue;
          const data = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
          const entries = Object.entries(data);
          if (entries.length === 0) continue;

          const diffs = {};
          let diffCount = 0;
          const arr = new Array(keys.length).fill(0);
          for (const [k, v] of entries) {
            const idx = keyIndex[k];
            if (idx === undefined) continue;
            if (typeof v === "string" && v !== enValues[idx]) {
              arr[idx] = v;
              diffs[idx] = v;
              diffCount++;
            }
          }

          if (diffCount === 0) continue;
          packedTables[code.toLowerCase()] = diffCount > keys.length * 0.35 ? arr : diffs;
        }

        const metaRaw = JSON.parse(readFileSync(path.join(dir, "_meta.json"), "utf8"));
        const formulasRaw = JSON.parse(readFileSync(path.join(dir, "_formulas.json"), "utf8"));

        const compressedTablesB64 = Buffer.from(
          deflateSync(new TextEncoder().encode(JSON.stringify(packedTables)), { level: 9 }),
        ).toString("base64");

        const contents = `
import { inflateSync } from "fflate";
export const SUPPORTED_LOCALES = ${JSON.stringify(supported)};
const KEYS = ${JSON.stringify(keys)};
const KEY_INDEX = Object.fromEntries(KEYS.map((k, i) => [k, i]));
const EN_ARR = ${JSON.stringify(enValues)};
const TABLES_B64 = ${JSON.stringify(compressedTablesB64)};
let decodedTables = null;
function getTables() {
  if (decodedTables) return decodedTables;
  const bin = atob(TABLES_B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  decodedTables = JSON.parse(new TextDecoder().decode(inflateSync(bytes)));
  return decodedTables;
}
export const EN_MESSAGES = Object.fromEntries(KEYS.map((k, i) => [k, EN_ARR[i]]));
export function getLocaleMessage(locale, key) {
  const idx = KEY_INDEX[key];
  if (idx === undefined) return undefined;
  const lc = locale.toLowerCase();
  if (lc === "en") return EN_ARR[idx];
  const tbl = getTables()[lc];
  if (!tbl) return undefined;
  const val = tbl[idx];
  return typeof val === "string" ? val : undefined;
}
export const LOCALE_META_RAW = ${JSON.stringify(metaRaw)};
export const FORMULA_ALIASES_RAW = ${JSON.stringify(formulasRaw)};
`;
        return {
          contents,
          loader: "js",
          resolveDir: dir,
          watchFiles: files.map((f) => path.join(dir, f)),
        };
      });
    },
  };
}
