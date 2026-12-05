import { rmSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkTests } from "./testguard.ts";
import { Repo } from "./testrepo.ts";

const repos: Repo[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.remove();
});

function repository(files: Record<string, string>): Repo {
  const repo = new Repo(files);
  repos.push(repo);
  return repo;
}

// An empty text stands for a file that is deleted.
function check(
  before: Record<string, string>,
  after: Record<string, string>,
): string[] {
  const repo = repository(before);
  for (const [file, text] of Object.entries(after)) {
    if (text) repo.write(file, text);
    else rmSync(path.join(repo.root, file));
  }
  return checkTests(repo.root);
}

const [a, b, c] = ["server/a.test.ts", "scripts/b.test.ts", "server/c.ts"];
const x = "it('x', f);\n";
const skip = "it.skip('x', f);\n";
const gone = (file: string, title = "'x'") =>
  `${file}: test removed: \`${title}\``;
const added = (file: string, call = "it.skip 'x'") =>
  `${file}: skipped or focused test: \`${call}\``;

describe("removed tests", () => {
  it("reports a wrapped test replaced by another", () => {
    const before = { [a]: 'test(\n  "checks",\n  f,\n);' };
    expect(check(before, { [a]: x })).toEqual([gone(a, '"checks"')]);
  });

  it("reports one commented out or deleted", () => {
    const found = check({ [a]: x, [b]: x }, { [a]: `// ${x}`, [b]: "" });
    expect(found).toEqual([gone(b), gone(a)]);
  });

  it("lets a test be edited or moved to another file", () => {
    const before = `${x}it.each<Row>(rows)('y', f);`;
    const after = "it('x', async () => {});it.each<{ n: 1 }>(rows)('y', f);";
    expect(check({ [a]: before }, { [a]: "", [b]: after })).toEqual([]);
  });

  it("counts same-named tests one for one", () => {
    expect(check({ [a]: x, [b]: x }, { [a]: "" })).toEqual([gone(a)]);
  });

  const idle = "server/a.spec.ts server/a.test.js web/a.test.svelte";
  const unrun = `${idle} a.test.ts core/a.test.ts packages/x/a.test.ts core/app/conformance/a.ts ${c}`;
  it.each(unrun.split(" "))("never moves a test to %s", (to) => {
    expect(check({ [a]: x }, { [a]: "", [to]: x })).toEqual([gone(a)]);
  });

  const ran = "core/app/src/a.test.ts plugins/p/a.test.ts web/a.spec.js";
  const run = `${ran} packages/ui/a.test.tsx`.split(" ");
  const manifest = (test: string) => JSON.stringify({ scripts: { test } });
  const runs = manifest("vitest run --passWithNoTests");
  const ui = "packages/ui/package.json";
  it.each(run)("lets a test move to %s", (to) => {
    const before = { [a]: x, "web/package.json": runs, [ui]: runs };
    expect(check(before, { [a]: "", [to]: x })).toEqual([]);
  });

  it.each([
    "{}",
    '{ "scripts": {} }',
    manifest("echo skipped"),
    manifest("vitest run --exclude '**'"),
    manifest("vitest run || true"),
  ])("never moves a test into a package that has %s", (text) => {
    const after = { [a]: "", "packages/ui/a.test.ts": x };
    expect(check({ [a]: x, [ui]: text }, after)).toEqual([gone(a)]);
  });

  it("never moves a test into a package that has no manifest", () => {
    const after = { [a]: "", "packages/ui/a.test.ts": x };
    expect(check({ [a]: x }, after)).toEqual([gone(a)]);
  });

  it("reports a test edited as its package stops running tests", () => {
    const file = "packages/ui/a.test.ts";
    const after = { [file]: `// edited\n${x}`, [ui]: "{}" };
    expect(check({ [file]: x, [ui]: runs }, after)).toEqual([gone(file)]);
  });

  it("passes the removal of a helper named like a test function", () => {
    const helper = "export function test(v: string) {}\nif (test(input)) {}";
    expect(check({ [c]: helper }, { [c]: "" })).toEqual([]);
  });
});

describe("new skips", () => {
  it("reports a skip, focus or copy", () => {
    const after = { [a]: skip + skip, [b]: "it.only('y', f);" };
    expect(check({ [a]: skip }, after)).toEqual([
      added(a),
      added(b, "it.only 'y'"),
    ]);
  });

  it("reports a changed condition but not a reflowed one", () => {
    const before = { [a]: "it.runIf(isCI)('x', f);" };
    const changed = { [a]: "it.runIf(false)('x', f);" };
    expect(check(before, changed)).toEqual([added(a, "it.runIf(false) 'x'")]);
    const reflowed = "{\n it.runIf(\n isCI,\n )('x', f) }";
    expect(check(before, { [a]: reflowed })).toEqual([]);
  });

  it("lets a skip move with its file, but not multiply on the way", () => {
    const text = `${skip}test.skipIf(ci)('y', f);\n`;
    expect(check({ [a]: text }, { [a]: "", [b]: text })).toEqual([]);
    const more = { [a]: "", [b]: text + skip };
    expect(check({ [a]: text }, more)).toEqual([added(b)]);
  });

  it("reports a skip moved to another test, not one reordered", () => {
    const two = "it('y', f);\n";
    const before = { [a]: skip + two };
    const moved = { [a]: `${x}it.skip('y', f);` };
    expect(check(before, moved)).toEqual([added(a, "it.skip 'y'")]);
    expect(check(before, { [a]: two + skip })).toEqual([]);
  });

  it("lets a skipped test move out of a file that stays", () => {
    const kept = "it('y', f);";
    const after = { [a]: kept, [b]: skip };
    expect(check({ [a]: skip + kept }, after)).toEqual([]);
  });

  it("lets a skipped test move away from another of its name", () => {
    const other = "it('x', g);";
    expect(check({ [a]: skip + other }, { [a]: other, [b]: skip })).toEqual([]);
  });

  const hook = (body: string) => `beforeEach((c) => { c.skip(); ${body} });\n`;
  const inHook = "beforeEach context.skip()";

  it("lets the body of a hook that skips be edited", () => {
    expect(check({ [a]: hook("one()") }, { [a]: hook("two()") })).toEqual([]);
  });

  it("reports a skip newly put in a hook", () => {
    const after = { [a]: hook("") + hook("") };
    expect(check({ [a]: hook("") }, after)).toEqual([added(a, inHook)]);
  });

  it("lets a hook skip move with its hook, not off one that stays", () => {
    const before = { [a]: hook("") };
    expect(check(before, { [a]: "", [b]: hook("") })).toEqual([]);
    const after = { [a]: "beforeEach(() => {});", [b]: hook("") };
    expect(check(before, after)).toEqual([added(b, inHook)]);
  });

  it("does not let a skip taken off one test cover another of its name", () => {
    expect(check({ [a]: skip }, { [a]: x, [b]: skip })).toEqual([added(b)]);
  });
});

describe("the change", () => {
  it("sees what is committed", () => {
    const repo = repository({ [a]: x });
    repo.git("mv", a, "a.txt");
    repo.commit("test: rename");
    expect(checkTests(repo.root)).toEqual([gone(a)]);
  });

  it("reports a file it cannot parse, before or after", () => {
    const unread = (when: string) =>
      `${a}: cannot be parsed ${when}, so it cannot be checked`;
    expect(check({ [a]: "it(" }, { [a]: x })).toEqual([unread("as it was")]);
    expect(check({}, { [a]: "it(" })).toEqual([unread("now")]);
  });

  it("fails without the main branch", () => {
    const repo = repository({});
    repo.git("branch", "--delete", "--force", "main");
    expect(() => checkTests(repo.root)).toThrow("no `origin/main` or `main`");
  });
});
