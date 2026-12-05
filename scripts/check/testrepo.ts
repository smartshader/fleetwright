import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "./git.ts";

/** A throwaway git repository for tests that run a check end to end. */
export class Repo {
  /** The repository's directory. */
  readonly root = mkdtempSync(path.join(tmpdir(), "check-"));

  /** Starts on a `work` branch cut from a `main` that holds `files`. */
  constructor(files: Record<string, string> = {}) {
    this.git("init", "--quiet", "--initial-branch=main");
    for (const [file, text] of Object.entries(files)) this.write(file, text);
    this.git("add", "--all");
    this.commit("chore: base");
    this.git("switch", "--quiet", "--create", "work");
  }

  /** Runs git with an identity that does not depend on the machine's. */
  git(...args: string[]): string {
    const settings = [
      "user.name=test",
      "user.email=test@example.com",
      "commit.gpgsign=false",
    ];
    return git(this.root, [...settings.flatMap((s) => ["-c", s]), ...args]);
  }

  /** Commits what is staged, even if that is nothing. */
  commit(message: string, ...args: string[]): void {
    this.git(
      "commit",
      "--quiet",
      "--allow-empty",
      "--message",
      message,
      ...args,
    );
  }

  /** Writes a file, creating its directory. */
  write(file: string, text: string): void {
    const target = path.join(this.root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }

  /** Deletes the repository. */
  remove(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}
