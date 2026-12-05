import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkCommits } from "./commits.ts";
import { Repo } from "./testrepo.ts";

const signed = "Signed-off-by: Test <test@example.com>";
const disclosed =
  "Co-Authored-By: Claude Code (claude-opus-5-5) <noreply@anthropic.com>";
const bot = "--author=helper[bot] <1+helper[bot]@users.noreply.github.com>";

let repo: Repo;
beforeEach(() => {
  repo = new Repo();
});
afterEach(() => {
  repo.remove();
});

const subjects = (found: string[]): number =>
  found.filter((v) => v.includes("not a conventional commit")).length;

describe("the commit check", () => {
  it("reads conventional subjects", () => {
    for (const good of [
      "feat: add x",
      "fix(check): y",
      "refactor!: z",
      "ci(lint)!: w",
    ]) {
      repo.commit(`${good}\n\n${signed}`);
    }
    expect(checkCommits(repo.root)).toEqual([]);
    const bad = [
      "add x",
      "Feat: add x",
      "feature: add x",
      "fix(): y",
      "fix(a b): y",
      "fix:y",
      "fix: ",
      "fixup! feat: add x",
      "Merge branch 'main'",
    ];
    for (const subject of bad) repo.commit(`${subject}\n\n${signed}`);
    expect(subjects(checkCommits(repo.root))).toBe(bad.length);
  });

  it("passes a clean history, an agent's disclosed commit included", () => {
    repo.commit(`feat: a\n\nBody.\n\n${signed}`);
    repo.commit(`fix: b\n\n${disclosed}\n${signed}`, bot);
    expect(checkCommits(repo.root)).toEqual([]);
  });

  it("fails each broken rule", () => {
    repo.commit("added a");
    repo.commit(`fix: b\n\n${signed} is not a trailer here.\n\nMore text.`);
    repo.commit(
      `fix: c\n\nCo-Authored-By: Test <test@example.com>\n${signed}`,
      "--author=Claude <noreply@anthropic.com>",
    );
    const found = checkCommits(repo.root);
    const count = (text: string): number =>
      found.filter((v) => v.includes(text)).length;
    expect([
      subjects(found),
      count("no `Signed-off-by`"),
      count("written by an agent"),
      found.length,
    ]).toEqual([1, 2, 1, 4]);
  });

  it("needs the trailer from a bot author or an agent committer", () => {
    repo.commit(`fix: a\n\n${signed}`, bot);
    repo.git(
      "-c",
      "user.name=Claude",
      "-c",
      "user.email=noreply@anthropic.com",
      "commit",
      "--quiet",
      "--allow-empty",
      "--author=Person <person@example.com>",
      `--message=fix: b\n\n${signed}`,
    );
    const found = checkCommits(repo.root);
    expect(found).toHaveLength(2);
    expect(found.every((v) => v.includes("written by an agent"))).toBe(true);
  });
});

describe("an agent's disclosure trailer", () => {
  const found = (trailer: string): string[] => {
    repo.commit(`fix: a\n\nCo-Authored-By: ${trailer}\n${signed}`, bot);
    return checkCommits(repo.root);
  };

  it.each([
    "Claude Code (claude-opus-5-5)",
    "Claude Code (claude-sonnet-5-5) <noreply@anthropic.com>",
    "Codex (gpt-5.1-codex) <noreply@openai.com>",
    "Claude Opus 5.5 <noreply@anthropic.com>",
    "Claude Fable 5.2 <noreply@anthropic.com>",
    "Claude Sonnet 5",
    "Claude Opus 4.6 (1M context) <noreply@anthropic.com>",
  ])("may read %j", (trailer) => {
    expect(found(trailer)).toEqual([]);
  });

  it.each([
    "x <a@anthropic.com>",
    "Claude <noreply@anthropic.com>",
    "Claude Code <5+claude[bot]@users.noreply.github.com>",
    "helper[bot] <1+helper[bot]@users.noreply.github.com>",
    "Claude Code (opus) <noreply@anthropic.com>",
    "Test (v2) <test@example.com>",
    "(claude-opus-5-5) <noreply@anthropic.com>",
    "claude-opus-5-5 <noreply@anthropic.com>",
    "5.5 <noreply@anthropic.com>",
    "claude 5 [bot] <noreply@anthropic.com>",
  ])("must name the agent and model, unlike %j", (trailer) => {
    expect(found(trailer)).toEqual([
      expect.stringContaining("written by an agent"),
    ]);
  });
});

describe("the commit check against main", () => {
  it("checks the branch's commits, not the merge, on a pull request merge commit", () => {
    repo.commit("unsigned work");
    repo.git("switch", "--quiet", "--detach", "main");
    repo.git("merge", "--quiet", "--no-ff", "--message=Merge it", "work");
    repo.git("update-ref", "refs/remotes/origin/main", "main");
    const found = checkCommits(repo.root);
    expect(found).toHaveLength(2);
    expect(found.join()).not.toContain("Merge it");
  });

  it("passes on main after a merge", () => {
    repo.commit(`feat: a\n\n${signed}`);
    repo.git("switch", "--quiet", "main");
    repo.git("merge", "--quiet", "--no-ff", "--message=Merge it", "work");
    repo.git("update-ref", "refs/remotes/origin/main", "main");
    expect(checkCommits(repo.root)).toEqual([]);
  });

  it("fails when history is missing", () => {
    repo.commit("unsigned work");
    const clone = path.join(repo.root, "clone");
    repo.git("clone", "--quiet", "--depth=1", `file://${repo.root}`, clone);
    expect(() => checkCommits(clone)).toThrow("shallow clone");
    repo.git("branch", "--quiet", "--move", "main", "trunk");
    expect(() => checkCommits(repo.root)).toThrow("no `origin/main` or `main`");
    repo.git("switch", "--quiet", "--orphan", "main");
    repo.commit("chore: unrelated");
    repo.git("switch", "--quiet", "work");
    expect(() => checkCommits(repo.root)).toThrow("merge-base");
  });
});
