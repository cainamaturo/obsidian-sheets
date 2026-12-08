import { spawnSync } from "node:child_process";
import process from "node:process";

const isWin = process.platform === "win32";
const npmBin = isWin ? "npm.cmd" : "npm";

const steps = [
  ["run", "typecheck"],
  ["run", "lint"],
  ["run", "test"],
  ["run", "build"],
  ["run", "check:css"],
  ["run", "check:i18n"],
  ["run", "check:size"],
];

for (const args of steps) {
  console.log(`\n==> ${npmBin} ${args.join(" ")}`);
  const res = isWin
    ? spawnSync("cmd.exe", ["/d", "/s", "/c", npmBin, ...args], { stdio: "inherit" })
    : spawnSync(npmBin, args, { stdio: "inherit" });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

console.log("\nAll quality checks passed.");
