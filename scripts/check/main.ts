// Repository checks, run as `node scripts/check/main.ts <check>` by `just check`.
import path from "node:path";
import { checkCommits } from "./commits.ts";
import { checkDependencies } from "./deps.ts";
import { checkDiff } from "./diff.ts";
import { checkRecords } from "./records.ts";

type Check = (root: string) => string[] | Promise<string[]>;

const checks = new Map<string, Check>([
  ["commits", checkCommits],
  ["deps", checkDependencies],
  ["diff", checkDiff],
  ["records", checkRecords],
  // Loaded on use: it needs installed packages and the other checks do not.
  [
    "suppressions",
    async (root) => (await import("./suppressions.ts")).checkSuppressions(root),
  ],
  ["tests", async (root) => (await import("./testguard.ts")).checkTests(root)],
]);
const name = process.argv[2] ?? "";
const check = checks.get(name);
if (check === undefined) {
  console.error(`usage: main.ts <${[...checks.keys()].join("|")}>`);
  process.exit(2);
}
const violations = await check(path.resolve(import.meta.dirname, "../.."));
for (const violation of violations)
  console.error(`check ${name}: ${violation}`);
if (violations.length > 0) process.exit(1);
console.log(`check ${name}: ok`);
