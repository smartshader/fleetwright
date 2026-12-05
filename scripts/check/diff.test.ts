import { chmodSync, renameSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readChange, type FileChange } from "./change.ts";
import { checkDiff, component, sizeCap } from "./diff.ts";
import { Repo } from "./testrepo.ts";

const lines = (count: number): string => "x\n".repeat(count);
const over = (size: number): string =>
  `${String(size)} changed lines, over the cap of 600`;

let repo: Repo;
beforeEach(() => {
  repo = new Repo({ "web/src/é.ts": "old\n" });
});
afterEach(() => {
  repo.remove();
});

const commit = (file: string, text: string): void => {
  repo.write(file, text);
  repo.git("add", "--all");
  repo.commit("feat: change");
};

const files = (): FileChange[] =>
  readChange(repo.root).files.sort((a, b) => (a.path < b.path ? -1 : 1));

describe("the change", () => {
  it("counts tracked and untracked files, whatever their names", () => {
    repo.git("config", "diff.noprefix", "true");
    repo.write("web/src/é.ts", "new\n--- dashes\n");
    repo.write('web/src/a\tb "c".ts', "no newline");
    expect(files()).toEqual([
      { path: 'web/src/a\tb "c".ts', isNew: true, lines: 1 },
      { path: "web/src/é.ts", isNew: false, lines: 3 },
    ]);
  });

  it("counts an untracked binary as it does once staged", () => {
    repo.write("web/logo.bin", `\0${lines(sizeCap + 1)}`);
    repo.write("web/empty", "");
    const expected = [
      { path: "web/empty", isNew: true, lines: 0 },
      { path: "web/logo.bin", isNew: true, lines: 0 },
    ];
    expect(files()).toEqual(expected);
    repo.git("add", "--all");
    expect(files()).toEqual(expected);
  });

  it("counts an untracked link, even a broken one, as one line", () => {
    symlinkSync("nowhere", path.join(repo.root, "web/link"));
    expect(files()).toEqual([{ path: "web/link", isNew: true, lines: 1 }]);
  });

  it("counts an untracked repository as the one line staging it adds", () => {
    const nested = path.join(repo.root, "server/nested");
    repo.git("init", "--quiet", nested);
    repo.write("server/nested/a.ts", lines(sizeCap + 1));
    repo.git("-C", nested, "add", "--all");
    repo.git("-C", nested, "commit", "--quiet", "-mchore: a");
    const expected = [{ path: "server/nested", isNew: true, lines: 1 }];
    expect(files()).toEqual(expected);
    repo.git("add", "--all");
    expect(files()).toEqual(expected);
  });

  it("fails on an untracked file git cannot read", () => {
    repo.write("web/secret", "a\n");
    chmodSync(path.join(repo.root, "web/secret"), 0);
    expect(files).toThrow("web/secret");
  });

  it("reads a rename as a removal and a new file", () => {
    renameSync(
      path.join(repo.root, "web/src/é.ts"),
      path.join(repo.root, "web/src/e.ts"),
    );
    repo.git("add", "--all");
    expect(files()).toEqual([
      { path: "web/src/e.ts", isNew: true, lines: 1 },
      { path: "web/src/é.ts", isNew: false, lines: 1 },
    ]);
  });
});

describe("the size cap", () => {
  it("is inclusive, and counts removed lines", () => {
    commit("server/a.ts", lines(sizeCap - 1));
    repo.write("server/b.ts", lines(1));
    expect(checkDiff(repo.root)).toEqual([]);
    rmSync(path.join(repo.root, "web/src/é.ts"));
    expect(checkDiff(repo.root)).toContain(over(601));
  });

  it("leaves out lock files and generated output, told by path", () => {
    for (const file of [
      "pnpm-lock.yaml",
      "web/package-lock.json",
      "yarn.lock",
      "server/openapi.json",
      "packages/api-client/src/generated/schema.d.ts",
      "plugins/store-postgres/migrations/meta/0001_snapshot.json",
    ]) {
      repo.write(file, lines(sizeCap + 1));
      expect(checkDiff(repo.root).join()).not.toContain("changed lines");
      rmSync(path.join(repo.root, file));
    }
    repo.write("server/src/generated/a.ts", `// @generated\n${lines(sizeCap)}`);
    expect(checkDiff(repo.root)).toEqual([over(601)]);
  });
});

describe("one component", () => {
  it.each([
    ["core/domain/src/a.ts", "core/domain"],
    ["plugins/forge-github/package.json", "plugins/forge-github"],
    ["packages/ui/a.ts", "packages/ui"],
    ["server/package.json", "server"],
    ["scripts/check/a.ts", "scripts"],
    ["web/a.ts", "web"],
    ["infra/main.tf", "infra"],
    ["plugins/AGENTS.md", undefined],
    ["docs/architecture/01-layers.md", undefined],
    ["justfile", undefined],
  ])("places %s", (file, expected) => {
    expect(component(file)).toBe(expected);
  });

  it("passes one component beside core/app, docs and root files", () => {
    commit("core/app/src/a.ts", "a\n");
    commit("plugins/forge-github/src/a.ts", "a\n");
    repo.write("docs/notes.md", "a\n");
    repo.write("justfile", "a\n");
    expect(checkDiff(repo.root)).toEqual([]);
  });

  it("fails two components, core/app aside", () => {
    commit("core/app/src/a.ts", "a\n");
    commit("core/domain/src/a.ts", "a\n");
    repo.write("web/src/é.ts", "new\n");
    expect(checkDiff(repo.root)).toEqual([
      "touches more than one component: core/domain, web",
    ]);
  });
});

describe("the diff check against main", () => {
  const merge = (): void => {
    repo.git("merge", "--quiet", "--no-ff", "--message=Merge it", "work");
  };
  const publish = (): void => {
    repo.git("update-ref", "refs/remotes/origin/main", "main");
  };

  it("checks only the branch's change on a pull request merge commit", () => {
    commit("server/a.ts", lines(sizeCap + 1));
    repo.git("switch", "--quiet", "main");
    commit("infra/main.tf", lines(sizeCap + 1));
    publish();
    repo.git("switch", "--quiet", "--detach");
    merge();
    expect(checkDiff(repo.root)).toEqual([over(601)]);
  });

  it("passes on main after a merge", () => {
    commit("server/a.ts", lines(sizeCap + 1));
    repo.git("switch", "--quiet", "main");
    merge();
    publish();
    expect(checkDiff(repo.root)).toEqual([]);
  });

  it("fails when history is missing", () => {
    commit("server/a.ts", "a\n");
    const clone = path.join(repo.root, "clone");
    repo.git("clone", "--quiet", "--depth=1", `file://${repo.root}`, clone);
    expect(() => checkDiff(clone)).toThrow("shallow clone");
  });
});
