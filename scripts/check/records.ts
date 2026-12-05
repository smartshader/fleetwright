// A new package, dependency or migration adds a decision record, or a commit
// message cites one.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { readChange, type Change } from "./change.ts";
import { dependencyNames } from "./deps.ts";
import { git } from "./git.ts";

const decisions = "docs/architecture/decisions";

/** What the change adds that needs a decision record. */
function additions(root: string, { base, files }: Change): string[] {
  return files.flatMap(({ path: file, isNew }) => {
    const found: string[] = [];
    const manifest = path.posix.basename(file) === "package.json";
    if (isNew && manifest && file !== "package.json") {
      found.push(`new package ${file}`);
    }
    if (isNew && file.split("/").includes("migrations")) {
      found.push(`new migration ${file}`);
    }
    if (!manifest) return found;
    const now = path.join(root, file);
    const before = dependencyNames(
      file,
      isNew ? "" : git(root, ["show", `${base}:${file}`]),
    );
    const after = dependencyNames(
      file,
      existsSync(now) ? readFileSync(now, "utf8") : "",
    );
    for (const name of after) {
      if (!before.has(name))
        found.push(`new dependency \`${name}\` in ${file}`);
    }
    return found;
  });
}

/** Record numbers cited as `decision 0013`, `decisions/0013` or `ADR 0013`. */
export function citations(text: string): string[] {
  const cited = text.toLowerCase().matchAll(/(?:decision|adr)[s/ #:]*(\d+)/g);
  return [...cited]
    .map(([, digits = ""]) => digits)
    .filter((digits) => digits.length === 4);
}

/** Checks the change in the repository at `root`. */
export function checkRecords(root: string): string[] {
  const change = readChange(root);
  const added = change.files.some(
    (f) =>
      f.isNew &&
      path.posix.dirname(f.path) === decisions &&
      f.path.endsWith(".md"),
  );
  const existing = readdirSync(path.join(root, decisions));
  const messages = git(root, [
    "log",
    "--no-show-signature",
    "--format=%B",
    `${change.base}..HEAD`,
  ]);
  const cited = citations(messages).some((number) =>
    existing.some((record) => record.startsWith(`${number}-`)),
  );
  if (added || cited) return [];
  return additions(root, change).map(
    (addition) =>
      `${addition} needs a decision record: add one or cite one in a commit message, e.g. \`decision 0013\``,
  );
}
