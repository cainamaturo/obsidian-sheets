import { statSync } from "node:fs";
import process from "node:process";

const MAX_MAIN_JS_BYTES = 150 * 1024;
const MAX_STYLES_CSS_BYTES = 50 * 1024;

const mainSize = statSync("main.js").size;
const cssSize = statSync("styles.css").size;

const fmt = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

console.log(`Bundle size: main.js = ${fmt(mainSize)} (limit ${fmt(MAX_MAIN_JS_BYTES)})`);
console.log(`Styles size: styles.css = ${fmt(cssSize)} (limit ${fmt(MAX_STYLES_CSS_BYTES)})`);

let failed = false;
if (mainSize > MAX_MAIN_JS_BYTES) {
  console.error(`ERROR: main.js exceeded size budget (${fmt(mainSize)} > ${fmt(MAX_MAIN_JS_BYTES)}).`);
  failed = true;
}
if (cssSize > MAX_STYLES_CSS_BYTES) {
  console.error(`ERROR: styles.css exceeded size budget (${fmt(cssSize)} > ${fmt(MAX_STYLES_CSS_BYTES)}).`);
  failed = true;
}

if (failed) {
  process.exit(1);
}
