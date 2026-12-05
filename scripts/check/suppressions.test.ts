import { rmSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkSuppressions, suppressions } from "./suppressions.ts";
import { Repo } from "./testrepo.ts";

const approvedList = "docs/architecture/approved-suppressions.toml";
// Written in two parts so that jscpd and this check find no marker here.
const [start, end] = ["start", "end"].map((m) => `jscpd:ignore-${m}`) as [
  string,
  string,
];

const entry = (file: string, rule: string): string =>
  `[[suppression]]\nfile = "${file}"\nrule = "${rule}"\nreason = "x"\n`;
const found = (file: string, rule: string): string =>
  `${file}: new suppression not in approved-suppressions.toml: \`${rule}\``;

describe("suppression forms", () => {
  it.each([
    ["// @ts-ignore", ["@ts-ignore"]],
    ["/* @ts-expect-error: why */", ["@ts-expect-error"]],
    ["// @TS-NoCheck", ["@ts-nocheck"]],
    ["/** @ts-ignore */\nconst a = 1;", ["@ts-ignore"]],
    ["/* eslint-disable */", ["eslint-disable"]],
    ["// eslint-disable-line -- why", ["eslint-disable"]],
    [
      "// eslint-disable-next-line no-console, no-alert -- why",
      ["no-console", "no-alert"],
    ],
    [
      "/* eslint-disable\n  no-console,\n  no-alert\n*/",
      ["no-console", "no-alert"],
    ],
    [`// ${start}\nconst a = 1;\n/* ${end} */`, [start, end]],
    [`const s = "${start}";`, [start]],
    ["/**\n * @ts-ignore */", ["@ts-ignore"]],
    ["/* why\n   @ts-expect-error */", ["@ts-expect-error"]],
    ["/// @ts-ignore", ["@ts-ignore"]],
    ["/*\n\n  eslint-disable no-alert */", ["no-alert"]],
    ["// see eslint-disable no-console and @ts-ignore", []],
    ["/* we never write svelte-ignore here */", []],
    ["/* -- eslint-disable */", []],
    ["/** eslint-disable */", []],
  ])("reads %j", (text, rules) => {
    expect(suppressions("a.ts", text)).toEqual(rules);
  });

  it.each(["ts", "js", "mts", "cts", "mjs", "cjs", "tsx", "jsx"])(
    "reads .%s files",
    (extension) => {
      const file = `a.${extension}`;
      expect(suppressions(file, "// @ts-ignore")).toEqual(["@ts-ignore"]);
    },
  );
});

describe("inline settings", () => {
  it.each([
    ["/* eslint no-console: off -- why */", ["eslint no-console"]],
    ["/*eslint no-console:0*/", ["eslint no-console"]],
    [`/* eslint "no-console" : [ "off" ] */`, ["eslint no-console"]],
    [
      "/* eslint no-alert: 0, @typescript-eslint/no-shadow: off */",
      ["eslint no-alert", "eslint @typescript-eslint/no-shadow"],
    ],
    [
      "/* eslint max-lines: [error, 500] complexity: 2 */",
      ["eslint max-lines:[error,500]", "eslint complexity:2"],
    ],
    [
      `/* eslint quotes: [error, "a--b"], no-alert: off */`,
      [`eslint quotes:[error,"a--b"]`, "eslint no-alert"],
    ],
    ["/* eslint {no-alert: off} */", ["eslint {no-alert: off}"]],
  ])("reads %j", (text, rules) => {
    expect(suppressions("a.ts", text)).toEqual(rules);
  });
});

describe("where comments are", () => {
  it.each([
    ["<!-- svelte-ignore a11y_autofocus -->", ["a11y_autofocus"]],
    ["{#if a}<!-- svelte-ignore -->{/if}", ["svelte-ignore"]],
    ["<p>don't</p> {/* @ts-ignore */ a}", ["@ts-ignore"]],
    [
      "<script>\n  // svelte-ignore state_referenced_locally\n</script>",
      ["state_referenced_locally"],
    ],
    [
      "<script lang='ts'>\n  let a = '</p>'; // @ts-ignore\n</script>\n<p>it's</p>\n<!-- eslint-disable -->",
      ["@ts-ignore", "eslint-disable"],
    ],
    ["<div\n  // @ts-ignore\n  title='x'></div>", ["@ts-ignore"]],
    [
      '<script lang="ts" generics="T /* @ts-ignore */"></script>',
      ["@ts-ignore"],
    ],
    [`<!-- ${start} -->\n<p></p>\n<!-- ${end} -->`, [start, end]],
    [`<style>\n  /* ${start} */\n</style>`, [start]],
    ["<p>// @ts-ignore</p>{'/* eslint-disable */'}", []],
    ["<!-- no svelte-ignore or eslint-disable here -->", []],
    ["<!--\n  svelte-ignore a11y_autofocus\n-->", ["a11y_autofocus"]],
    [
      '<script lang="ts" generics="T, // @ts-ignore\n U"></script>',
      ["@ts-ignore"],
    ],
    [
      "\uFEFF<script lang='ts' generics='T /* eslint-disable */'></script>",
      ["eslint-disable"],
    ],
    ['<script lang="ts" generics="T extends \'@ts-ignore\'"></script>', []],
  ])("reads Svelte %j", (text, rules) => {
    expect(suppressions("a.svelte", text)).toEqual(rules);
  });

  it.each([
    ["a.ts", `const a = "// @ts-ignore", b = '/* eslint-disable */';`],
    ["a.mjs", "const pattern = /@ts-nocheck/;"],
    ["a.ts", "if (a) /\\/\\/ @ts-ignore/.test(s);"],
    ["a.ts", "const t = `// @ts-ignore ${a} /* eslint-disable */`;"],
    ["a.tsx", "const p = <p>// @ts-ignore {a} /* eslint-disable */</p>;"],
    [
      "a.svelte",
      "<script>\n  const a = '<!-- svelte-ignore x -->';\n</script>",
    ],
  ])("reads no comment in the literals of %s: %j", (file, text) => {
    expect(suppressions(file, text)).toEqual([]);
  });

  it.each([
    "const p = <p>a<//* eslint-disable */p>;",
    "const p = <>a<//* eslint-disable */>;",
    "const p = <a.b></a.b /* eslint-disable */>;",
    "const p = <p></p>; // eslint-disable",
  ])("finds the comment in a closing tag: %j", (text) => {
    expect(suppressions("a.tsx", text)).toEqual(["eslint-disable"]);
  });

  it.each([
    ["a.ts", "u.replace(/\\/*$/, ''); // @ts-ignore"],
    ["a.ts", "if (a) /`/.test(s); // @ts-ignore"],
    ["a.ts", "const r = i++ / b; // @ts-ignore ` char"],
    ["a.ts", "const s = `${\n  // @ts-ignore\n  a.b}`;"],
    ["a.ts", "const s = `${a /* @ts-ignore */}`;"],
    ["a.ts", "f(/* @ts-ignore */);"],
    ["a.ts", "const a = 1;\n// @ts-ignore"],
    ["a.tsx", "const p = <p>don't {/* @ts-ignore */}</p>;"],
  ])("finds the comment in %s: %j", (file, text) => {
    expect(suppressions(file, text)).toEqual(["@ts-ignore"]);
  });
});

const kept = "// @ts-ignore\nexport {};\n";
let repo: Repo;
function useRepo(): void {
  beforeEach(() => {
    repo = new Repo({ [approvedList]: "", "web/src/é.ts": kept });
  });
  afterEach(() => {
    repo.remove();
  });
}

describe("the check", () => {
  useRepo();

  it("passes suppressions that were there, and files that are not code", () => {
    repo.write("web/src/é.ts", `${kept}const a = 1;\n`);
    repo.write("docs/notes.md", `// @ts-ignore ${start}\n`);
    expect(checkSuppressions(repo.root)).toEqual([]);
    rmSync(path.join(repo.root, "web/src/é.ts"));
    expect(checkSuppressions(repo.root)).toEqual([]);
  });

  it("fails on one more, committed or untracked, until it is approved", () => {
    repo.write("web/src/é.ts", `${kept}// @ts-ignore\n`);
    repo.git("add", "--all");
    repo.commit("feat: change");
    repo.write("web/src/new.svelte", "<!-- svelte-ignore a11y -->\n");
    expect(checkSuppressions(repo.root)).toEqual([
      found("web/src/é.ts", "@ts-ignore"),
      found("web/src/new.svelte", "a11y"),
    ]);
    const once = entry("web/src/é.ts", "@ts-ignore");
    repo.write(approvedList, once + once + entry("web/src/new.svelte", "a11y"));
    expect(checkSuppressions(repo.root)).toEqual([]);
  });

  it("lets one approval cover one rule once", () => {
    repo.write(approvedList, entry("server/a.ts", "no-console"));
    const line = "// eslint-disable-line no-console\n";
    repo.write("server/a.ts", line);
    expect(checkSuppressions(repo.root)).toEqual([]);
    repo.write("server/a.ts", "// eslint-disable-line no-console, no-alert\n");
    expect(checkSuppressions(repo.root)).toEqual([
      found("server/a.ts", "no-alert"),
    ]);
    repo.write("server/a.ts", line + line);
    expect(checkSuppressions(repo.root)).toEqual([
      found("server/a.ts", "no-console"),
    ]);
  });

  it("reports a file it cannot parse", () => {
    repo.write("web/a.ts", "const = ;\n");
    repo.write("web/b.svelte", "<div>\n");
    expect(checkSuppressions(repo.root)).toEqual(
      ["web/a.ts", "web/b.svelte"].map(
        (file) => `${file}: cannot be parsed, so it cannot be checked`,
      ),
    );
  });

  it.each([
    ['file = "a.ts"\nrul = "x"\nreason = "x"', "rule"],
    ['file = "a.ts"\nrule = " "\nreason = "x"', "rule"],
    ['rule = "x"\nreason = "x"', "file"],
    ['file = "a.ts"\nrule = "x"', "reason"],
  ])("refuses the approval %j", (text, key) => {
    repo.write(approvedList, `[[suppression]]\n${text}\n`);
    expect(() => checkSuppressions(repo.root)).toThrow(
      `entry 1 needs a non-empty \`${key}\``,
    );
  });

  it("fails loudly without history or the approved list", () => {
    rmSync(path.join(repo.root, approvedList));
    expect(() => checkSuppressions(repo.root)).toThrow("ENOENT");
    repo.git("branch", "--delete", "main");
    expect(() => checkSuppressions(repo.root)).toThrow("to compare against");
  });
});

describe("approving inline settings", () => {
  useRepo();

  it("keeps inline settings apart from disables, whatever their spacing", () => {
    repo.write(approvedList, entry("server/a.ts", "no-console"));
    repo.write("server/a.ts", "/* eslint no-console: off */\n");
    expect(checkSuppressions(repo.root)).toEqual([
      found("server/a.ts", "eslint no-console"),
    ]);
    repo.write(approvedList, entry("server/a.ts", "eslint no-console"));
    repo.write("server/a.ts", "/*eslint no-console:0*/\n");
    expect(checkSuppressions(repo.root)).toEqual([]);
    repo.write("server/a.ts", "/* eslint no-console: [warn] */\n");
    expect(checkSuppressions(repo.root)).toEqual([
      found("server/a.ts", "eslint no-console:[warn]"),
    ]);
  });
});
