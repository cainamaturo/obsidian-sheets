import { spawnSync } from "node:child_process";
import process from "node:process";

const isWin = process.platform === "win32";
const npmBin = isWin ? "npm.cmd" : "npm";
const verbose = process.argv.includes("--verbose");

const steps = [
  ["run", "typecheck"],
  ["run", "lint"],
  ["run", "test"],
  ["run", "build"],
  ["run", "check:css"],
  ["run", "check:i18n"],
  ["run", "check:lines"],
  ["run", "check:size"],
];

for (const args of steps) {
  const name = args[1] ?? args.join(" ");
  const start = Date.now();
  if (verbose) {
    console.log(`\n==> ${npmBin} ${args.join(" ")}`);
  }
  const res = isWin
    ? spawnSync("cmd.exe", ["/d", "/s", "/c", npmBin, ...args], {
        stdio: verbose ? "inherit" : "pipe",
        encoding: "utf8",
      })
    : spawnSync(npmBin, args, {
        stdio: verbose ? "inherit" : "pipe",
        encoding: "utf8",
      });
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  if (res.status !== 0) {
    if (!verbose) {
      console.error(`✗ ${name} (${elapsed}s)`);
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
    }
    process.exit(res.status ?? 1);
  }
  if (!verbose) {
    console.log(`✓ ${name} (${elapsed}s)`);
  }
}

console.log("\nAll quality checks passed.");
