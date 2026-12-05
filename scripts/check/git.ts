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
