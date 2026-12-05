// A change removes no test and adds no skip or focus.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readChange } from "./change.ts";
import { parseObject } from "./deps.ts";
import { git } from "./git.ts";
import { code } from "./suppressions.ts";
import { scanTests, type Scan } from "./testscan.ts";

interface Versions {
  file: string;
  before: Scan;
  after: Scan;
}

// What the runners pick up: the root `vitest.config.ts`, and Vitest's defaults
// in `web/` and the packages that run it. A new one belongs here too.
const runners = [
  /^(?:(?:core|plugins)\/[^/]+|server|scripts)\/(?:.*\/)?[^/]*\.test\.ts$/,
  /^(?:web|packages\/(?:api-client|ui))\/.*\.(?:test|spec)\.[cm]?[jt]sx?$/,
];
const isRun = (file: string): boolean => runners.some((at) => at.test(file));

// Under those defaults a package runs its tests only while its script says so,
// with nothing added that could leave some out.
const testScript = /^vitest run(?: --passWithNoTests)?$/;

function isRunNow(root: string, file: string): boolean {
  if (!isRun(file)) return false;
  const [directory] = /^(?:web|packages\/[^/]+)\//.exec(file) ?? [];
  if (directory === undefined) return true;
  const manifest = path.join(root, directory, "package.json");
  if (!existsSync(manifest)) return false;
  const { scripts } = parseObject(manifest, readFileSync(manifest, "utf8"));
  return (
    typeof scripts === "object" &&
    scripts !== null &&
    "test" in scripts &&
    testScript.test(String(scripts.test))
  );
}

type Pool = Map<string, number>;

function put(pool: Pool, item: string): void {
  pool.set(item, (pool.get(item) ?? 0) + 1);
}

function take(pool: Pool, item: string): boolean {
  const left = pool.get(item) ?? 0;
  if (left > 0) pool.set(item, left - 1);
  return left > 0;
}

// A skip is matched within its own file first. One in another file covers it
// only if the test that one was on has left its file, so a skipped test can
// move, but a skip taken off one test cannot stand in for a skip put on
// another test of the same name.
function newSkips(files: readonly Versions[]): string[] {
  const moved: Pool = new Map();
  const added: { file: string; skip: string }[] = [];
  for (const { file, before, after } of files) {
    const old = [...before.skips];
    for (const { skip } of after.skips) {
      const at = old.findIndex((candidate) => candidate.skip === skip);
      if (at < 0) added.push({ file, skip });
      else old.splice(at, 1);
    }
    // How many tests of each title have left the file.
    const stayed: Pool = new Map();
    const gone: Pool = new Map();
    for (const title of after.titles) put(stayed, title);
    for (const title of before.titles)
      if (!take(stayed, title)) put(gone, title);
    for (const { skip, test } of old)
      if (!after.titles.includes(test) || take(gone, test)) put(moved, skip);
  }
  return added
    .filter(({ skip }) => !take(moved, skip))
    .map(({ file, skip }) => `${file}: skipped or focused test: \`${skip}\``);
}

// Matching by title across the whole change lets a test move between files,
// but an unrelated new test cannot stand in for a removed one. A test that a
// runner runs can only move to where one still does.
function removedTests(root: string, files: readonly Versions[]): string[] {
  const run: Pool = new Map();
  const other: Pool = new Map();
  for (const { file, after } of files)
    for (const test of after.tests)
      put(isRunNow(root, file) ? run : other, test);
  // Tests that run claim first, as only they are limited in what can cover them.
  return [...files]
    .sort((a, b) => Number(isRun(b.file)) - Number(isRun(a.file)))
    .flatMap(({ file, before }) =>
      before.tests
        .filter((t) => !take(run, t) && (isRun(file) || !take(other, t)))
        .map((t) => `${file}: test removed: \`${t}\``),
    );
}

/** Checks the change in the repository at `root`. */
export function checkTests(root: string): string[] {
  const { base, files } = readChange(root);
  const unread: string[] = [];
  const read = (file: string, text: string, when: string): Scan => {
    const scan = scanTests(file, text);
    if (scan) return scan;
    unread.push(`${file}: cannot be parsed ${when}, so it cannot be checked`);
    return { tests: [], titles: [], skips: [] };
  };
  const versions = files
    .filter(({ path: file }) => code.test(file))
    .map(({ path: file, isNew }) => {
      const now = path.join(root, file);
      const old = isNew ? "" : git(root, ["show", `${base}:${file}`]);
      const text = existsSync(now) ? readFileSync(now, "utf8") : "";
      return {
        file,
        before: read(file, old, "as it was"),
        after: read(file, text, "now"),
      };
    });
  return [...unread, ...newSkips(versions), ...removedTests(root, versions)];
}
