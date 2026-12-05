import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkRecords, citations } from "./records.ts";
import { Repo } from "./testrepo.ts";

const decisions = "docs/architecture/decisions";
const manifest = "core/domain/package.json";
const deps = (...names: string[]): string =>
  JSON.stringify({
    dependencies: Object.fromEntries(names.map((name) => [name, "1"])),
  });

let repo: Repo;
beforeEach(() => {
  repo = new Repo({
    [`${decisions}/0013-tooling.md`]: "# 0013\n",
    [manifest]: deps("zod"),
  });
});
afterEach(() => {
  repo.remove();
});

const added = (): string[] =>
  checkRecords(repo.root).map(
    (v) => v.split(" needs a decision record")[0] ?? "",
  );

describe("the record check", () => {
  it("passes a tree that adds nothing, and one that only moves a dependency", () => {
    expect(added()).toEqual([]);
    repo.write(manifest, '{"devDependencies": {"zod": "2"}}');
    repo.write("core/domain/src/run.ts", "export {};\n");
    expect(added()).toEqual([]);
  });

  it("fails a new package, dependency or migration, committed or not", () => {
    repo.write(manifest, deps("zod", "ai"));
    repo.write(
      "web/package.json",
      '{"peerDependencies": {"zod": "npm:left-pad@1"}}',
    );
    repo.git("add", "--all");
    repo.commit("feat: more");
    repo.write(
      "plugins/store-postgres/migrations/0001_init.sql",
      "select 1;\n",
    );
    expect(added().sort()).toEqual([
      "new dependency `ai` in core/domain/package.json",
      "new dependency `left-pad` in web/package.json",
      "new migration plugins/store-postgres/migrations/0001_init.sql",
      "new package web/package.json",
    ]);
  });

  it("accepts a citation of an existing record only", () => {
    repo.write(manifest, deps("zod", "ai"));
    repo.commit("feat: add ai\n\nSee decision 0042.");
    expect(added()).toHaveLength(1);
    repo.commit("docs: per decision 0013");
    expect(added()).toEqual([]);
  });

  it("accepts a new record only in the decisions directory", () => {
    repo.write(manifest, deps("zod", "ai"));
    repo.write(`${decisions}-notes.md`, "# notes\n");
    repo.write(`${decisions}/drafts/0014-ai.md`, "# draft\n");
    repo.write(`${decisions}/0014-ai.txt`, "0014\n");
    expect(added()).toHaveLength(1);
    repo.write(`${decisions}/0014-ai.md`, "# 0014\n");
    expect(added()).toEqual([]);
  });

  it("fails on a manifest it cannot read", () => {
    repo.write(manifest, "{");
    expect(() => checkRecords(repo.root)).toThrow(`cannot read ${manifest}`);
  });
});

it("reads citations", () => {
  const text =
    "Follows Decision 0009 and decisions/0010-async.md, ADR #0003; not decision 12 or ADR 00123.";
  expect(citations(text).sort()).toEqual(["0003", "0009", "0010"]);
  expect(citations("no records here")).toEqual([]);
});
