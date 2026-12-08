import { readFileSync } from "node:fs";
import process from "node:process";

const css = readFileSync("styles.css", "utf8");
const errors = [];

// Strip CSS block comments before inspecting tokens.
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

// 1. Balanced braces check.
let depth = 0;
for (let i = 0; i < stripped.length; i++) {
  if (stripped[i] === "{") depth++;
  else if (stripped[i] === "}") {
    depth--;
    if (depth < 0) {
      errors.push("Unexpected closing brace '}' in styles.css.");
      break;
    }
  }
}
if (depth !== 0) {
  errors.push(`Unbalanced braces in styles.css (remaining open depth: ${depth}).`);
}

// 2. Reject hardcoded hex colors and raw rgb/hsl literals (only Obsidian var() tokens allowed).
const lines = stripped.split(/\r?\n/);
const hexRe = /#[0-9a-fA-F]{3,8}\b/;
const rawRgbRe = /\brgba?\(\s*\d/;
const rawHslRe = /\bhsla?\(\s*\d/;

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (hexRe.test(line)) {
    errors.push(`Line ${i + 1}: Hardcoded hex color forbidden — use an Obsidian CSS variable: ${line.trim()}`);
  }
  if (rawRgbRe.test(line)) {
    errors.push(`Line ${i + 1}: Hardcoded rgb()/rgba() forbidden — use rgba(var(--*-rgb), alpha) or var(--*): ${line.trim()}`);
  }
  if (rawHslRe.test(line)) {
    errors.push(`Line ${i + 1}: Hardcoded hsl()/hsla() forbidden — use an Obsidian CSS variable: ${line.trim()}`);
  }
  if (line.includes("!important")) {
    errors.push(`Line ${i + 1}: Avoid !important so user themes and snippets can override styles: ${line.trim()}`);
  }
  if (line.includes(":has(")) {
    errors.push(`Line ${i + 1}: Avoid :has() selector in Obsidian plugin CSS — toggle classes in TypeScript instead: ${line.trim()}`);
  }
}

if (errors.length > 0) {
  console.error("CSS guardrail check failed:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log("CSS guardrail check passed (theme-safe Obsidian CSS variables only).");
