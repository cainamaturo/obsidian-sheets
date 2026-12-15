import { statSync } from "node:fs";
import process from "node:process";
import esbuild from "esbuild";
import { createPackLocalesPlugin } from "./pack-locales-plugin.mjs";

const MAX_CORE_JS_BYTES = 330 * 1024;
const MAX_TOTAL_JS_BYTES = 460 * 1024;
const MAX_STYLES_CSS_BYTES = 60 * 1024;

const mainSize = statSync("main.js").size;
const cssSize = statSync("styles.css").size;

// Compute core vs locale bundle attribution using esbuild metafile
const analysis = await esbuild.build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  minify: true,
  format: "cjs",
  target: "es2020",
  charset: "utf8",
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
  ],
  plugins: [createPackLocalesPlugin()],
  metafile: true,
  write: false,
});

const outMeta = Object.values(analysis.metafile.outputs)[0];
let localeBytes = 0;
let coreBytes = 0;
if (outMeta) {
  for (const [inputPath, info] of Object.entries(outMeta.inputs)) {
    const normalized = inputPath.replace(/\\/g, "/");
    if (normalized.includes("src/i18n/locales/")) {
      localeBytes += info.bytesInOutput;
    } else {
      coreBytes += info.bytesInOutput;
    }
  }
}

const fmt = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

console.log(`Bundle size: main.js = ${fmt(mainSize)} (limit ${fmt(MAX_TOTAL_JS_BYTES)})`);
console.log(`  Core code: ${fmt(coreBytes)} (limit ${fmt(MAX_CORE_JS_BYTES)})`);
console.log(`  Locale data: ${fmt(localeBytes)}`);
console.log(`Styles size: styles.css = ${fmt(cssSize)} (limit ${fmt(MAX_STYLES_CSS_BYTES)})`);

let failed = false;
if (coreBytes > MAX_CORE_JS_BYTES) {
  console.error(`ERROR: Core code exceeded budget (${fmt(coreBytes)} > ${fmt(MAX_CORE_JS_BYTES)}).`);
  failed = true;
}
if (mainSize > MAX_TOTAL_JS_BYTES) {
  console.error(`ERROR: main.js exceeded total budget (${fmt(mainSize)} > ${fmt(MAX_TOTAL_JS_BYTES)}).`);
  failed = true;
}
if (cssSize > MAX_STYLES_CSS_BYTES) {
  console.error(`ERROR: styles.css exceeded size budget (${fmt(cssSize)} > ${fmt(MAX_STYLES_CSS_BYTES)}).`);
  failed = true;
}

if (failed) {
  if (outMeta) {
    const topModules = Object.entries(outMeta.inputs)
      .sort((a, b) => b[1].bytesInOutput - a[1].bytesInOutput)
      .slice(0, 10);
    console.error("\nTop 10 modules by output size:");
    for (const [modPath, info] of topModules) {
      console.error(`  ${modPath.replace(/\\/g, "/")}: ${fmt(info.bytesInOutput)}`);
    }
  }
  process.exit(1);
}
