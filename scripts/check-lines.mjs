import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const MAX_LINES = 800;

// Allowlist of existing oversized files with their current line count as a ratchet ceiling.
// Files may shrink (and should be removed once <= 800 lines), never grow.
const CEILINGS = {
  "src/ui/VirtualGrid.ts": 2629,
  "src/state/store.ts": 1908,
  "src/formula/functions.ts": 1183,
  "src/views/SheetView.ts": 1005,
  "src/io/importers.ts": 980,
  "src/ui/SheetToolbar.ts": 893,
};

function collectTsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

const files = collectTsFiles("src").sort();
const failures = [];
const hints = [];

for (const filePath of files) {
  const rel = filePath.replace(/\\/g, "/");
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/).length;
  const ceiling = CEILINGS[rel] ?? MAX_LINES;

  if (lines > ceiling) {
    failures.push(`${rel}: ${lines} lines (limit ${ceiling})`);
  } else if (rel in CEILINGS) {
    if (lines <= MAX_LINES) {
      hints.push(`${rel} is now ${lines} lines (<= ${MAX_LINES}) — remove it from CEILINGS in scripts/check-lines.mjs.`);
    } else if (lines < ceiling) {
      hints.push(`${rel} shrank to ${lines} lines (ceiling ${ceiling}) — consider lowering its ceiling.`);
    }
  }
}

for (const stale of Object.keys(CEILINGS)) {
  if (!files.some((f) => f.replace(/\\/g, "/") === stale)) {
    hints.push(`${stale} no longer exists — remove it from CEILINGS in scripts/check-lines.mjs.`);
  }
}

if (failures.length > 0) {
  console.error("File line-count guardrail failed:\n");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(`Line-count check passed (${files.length} files, default limit ${MAX_LINES} lines).`);
for (const h of hints) {
  console.log(`  hint: ${h}`);
}
