import { readFileSync } from "node:fs";
import process from "node:process";

const version = (process.argv[2] ?? "").replace(/^v/, "").trim();
if (!version) {
  console.error("Usage: node scripts/extract-changelog.mjs <version>");
  process.exit(1);
}

const content = readFileSync("CHANGELOG.md", "utf8");
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const headerRe = new RegExp(`^## \\[${escaped}\\][^\\r\\n]*$`, "m");
const match = headerRe.exec(content);

if (!match) {
  process.exit(0);
}

const startIdx = match.index + match[0].length;
const rest = content.slice(startIdx);
const nextSection = rest.search(/\r?\n## \[|\r?\n\[[^\]]+\]:\s+https?:\/\//);
const body = (nextSection === -1 ? rest : rest.slice(0, nextSection)).trim();

if (body) {
  process.stdout.write(`${body}\n`);
}
