// The change under review: the working tree, uncommitted and untracked files
// included, against the commit where it left `main`.
import { spawnSync } from "node:child_process";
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

function lineCount([plus = "", minus = ""]: readonly string[]): number {
  return plus === "-" ? 0 : Number(plus) + Number(minus);
}

// Git counts an untracked file as it will once staged: nothing for a binary.
function untracked(root: string, file: string): FileChange {
  // A repository inside this one is listed as `dir/`; staged, it is a one-line
  // link to its commit.
  if (file.endsWith("/")) {
    return { path: file.slice(0, -1), isNew: true, lines: 1 };
  }
  const args = ["diff", "--no-index", "--numstat", "--no-ext-diff"];
  const { status, stdout, stderr } = spawnSync(
    "git",
    [...args, "--no-textconv", "--", "/dev/null", file],
    { cwd: root, encoding: "utf8" },
  );
  // Status 1 means the two differ, but also that git could not read one.
  if (status !== 0 && (status !== 1 || stdout === "")) {
    throw new Error(`git cannot count ${file}: ${stderr.trim()}`);
  }
  return { path: file, isNew: true, lines: lineCount(stdout.split("\t")) };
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
    return {
      path: file,
      isNew: added.has(file),
      lines: lineCount([plus, minus]),
    };
  });
  const others = git(root, ["ls-files", "-z", "--others", "--exclude-standard"])
    .split("\0")
    .filter((file) => file !== "")
    .map((file) => untracked(root, file));
  return { base: from, files: [...tracked, ...others] };
}
