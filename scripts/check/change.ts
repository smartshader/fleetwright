// The change under review: the working tree, uncommitted and untracked files
// included, against the commit where it left `main`.
import { readFileSync } from "node:fs";
import path from "node:path";
import { base, git } from "./git.ts";

/** One changed file. A rename reads as a removal and a new file. */
export interface FileChange {
  /** The path from the repository root. */
  path: string;
  /** Whether the file did not exist at the base. */
  isNew: boolean;
  /** Lines added plus lines removed; git counts none in a binary file. */
  lines: number;
}

/** A change and the commit it starts from. */
export interface Change {
  /** The commit the change starts from. */
  base: string;
  /** Every file that differs from it. */
  files: FileChange[];
}

function lineCount(text: string): number {
  return text.split("\n").length - (text === "" || text.endsWith("\n") ? 1 : 0);
}

/** Reads the change in the repository at `root`; throws if history is missing. */
export function readChange(root: string): Change {
  const from = base(root);
  // `-z` keeps git from quoting paths, and the drivers are off so the user's
  // git configuration cannot change what is counted.
  const diff = (...args: string[]): string[] =>
    git(root, [
      "diff",
      "-z",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      ...args,
      from,
      "--",
    ])
      .split("\0")
      .filter((field) => field !== "");
  const added = new Set(diff("--name-only", "--diff-filter=A"));
  const tracked = diff("--numstat").map((entry) => {
    const [plus = "", minus = "", ...rest] = entry.split("\t");
    const file = rest.join("\t");
    const lines = plus === "-" ? 0 : Number(plus) + Number(minus);
    return { path: file, isNew: added.has(file), lines };
  });
  const untracked = git(root, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ])
    .split("\0")
    .filter((file) => file !== "")
    .map((file) => ({
      path: file,
      isNew: true,
      lines: lineCount(readFileSync(path.join(root, file), "utf8")),
    }));
  return { base: from, files: [...tracked, ...untracked] };
}
