import { execFileSync } from "node:child_process";

/** Runs git in `root` and returns its output; throws if git fails. */
export function git(root: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function exists(root: string, ref: string): boolean {
  try {
    git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** The commit a change starts from: where `HEAD` left `origin/main`, or `main`. */
export function base(root: string): string {
  // A shallow clone hides commits, so a check over the range would pass unread.
  if (git(root, ["rev-parse", "--is-shallow-repository"]).trim() !== "false") {
    throw new Error("shallow clone; fetch the full history (fetch-depth: 0)");
  }
  const main = ["origin/main", "main"].find((ref) => exists(root, ref));
  if (main === undefined) {
    throw new Error("no `origin/main` or `main` branch to compare against");
  }
  return git(root, ["merge-base", main, "HEAD"]).trim();
}
