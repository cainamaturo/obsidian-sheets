import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const repoRoot = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(path.join(repoRoot, "manifest.json"), "utf8"));
const pluginId = manifest.id;

if (!pluginId || typeof pluginId !== "string" || /[\\/.]/.test(pluginId)) {
  throw new Error(`Invalid manifest.json plugin id: ${String(pluginId)}`);
}

// Hard safety guard: strictly deploy ONLY inside this repository's sandbox test/vault.
const allowedPluginsDir = path.resolve(repoRoot, "test", "vault", ".obsidian", "plugins");
const targetDir = path.resolve(allowedPluginsDir, pluginId);

if (!targetDir.startsWith(allowedPluginsDir + path.sep)) {
  throw new Error(`Refusing to deploy outside sandbox vault plugins dir: ${targetDir}`);
}

const vaultDir = path.resolve(repoRoot, "test", "vault");
if (!existsSync(path.join(vaultDir, ".obsidian"))) {
  throw new Error(`Sandbox vault not found at ${vaultDir}. Refusing to proceed.`);
}

mkdirSync(targetDir, { recursive: true });

for (const file of ["main.js", "manifest.json", "styles.css"]) {
  const src = path.join(repoRoot, file);
  if (!existsSync(src)) {
    throw new Error(`Missing build artifact ${file}. Run build before deploying.`);
  }
  copyFileSync(src, path.join(targetDir, file));
}

// Enable plugin in sandbox vault community-plugins.json if not already listed.
const communityPath = path.join(vaultDir, ".obsidian", "community-plugins.json");
let enabled = [];
if (existsSync(communityPath)) {
  try {
    const parsed = JSON.parse(readFileSync(communityPath, "utf8"));
    if (Array.isArray(parsed)) {
      enabled = parsed.filter((x) => typeof x === "string");
    }
  } catch {
    enabled = [];
  }
}
if (!enabled.includes(pluginId)) {
  enabled.push(pluginId);
  writeFileSync(communityPath, JSON.stringify(enabled, null, 2) + "\n", "utf8");
}

console.log(`Deployed "${pluginId}" strictly to sandbox vault: ${targetDir}`);
