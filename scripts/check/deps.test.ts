import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDependencies } from "./deps.ts";
import { git } from "./git.ts";

const entry = { deps: ["ai", "@fleetwright/ui"], dev: ["svelte", "@types/pg"] };
const allow = JSON.stringify({
  ".": { deps: [], dev: [] },
  "packages/ui": entry,
});

let root = "";
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const check = (
  manifest: object,
  file = "packages/ui/package.json",
): string[] => {
  root = mkdtempSync(path.join(tmpdir(), "check-"));
  git(root, ["init", "--quiet"]);
  const files = {
    "docs/architecture/dependencies.json": allow,
    "package.json": "{}",
    [file]: JSON.stringify(manifest),
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return checkDependencies(root);
};

const refused = [
  "*",
  "",
  "x",
  "latest",
  "^*",
  ">=0",
  ">=0.0.0-0",
  ">1",
  "<99999",
  "<=2",
  "1 || >=0",
  ">=1 || <2",
  "<2 >=1",
  "workspace:>=0",
  "npm:ai@<99999",
  "1 || *",
  "npm:ai",
  "npm:ai@*",
  "workspace:../ui",
  "catalog:",
  "file:../ai",
  "link:../ai",
  "git+https://example.com/ai.git",
  "git@example.com:a/ai.git",
  "https://example.com/ai.tgz",
  "github:a/ai",
  "a/ai#semver:^1",
  1,
];

describe("the dependency check", () => {
  it("passes listed packages at version ranges, from the registry or workspace", () => {
    expect(
      check({
        dependencies: {
          ai: "^1.2.3 || ~2.0.0-rc.1",
          "@fleetwright/ui": "workspace:*",
        },
        devDependencies: { svelte: "npm:svelte@>= 5 <6", "@types/pg": "8.x" },
        peerDependencies: { svelte: "1.0.0 - 2.0.0", ai: "5" },
      }),
    ).toEqual([]);
  });

  it("fails an unlisted package, or one listed for another use", () => {
    expect(
      check({
        dependencies: { svelte: "5" },
        optionalDependencies: { "left-pad": "1" },
        devDependencies: { ai: "1" },
      }),
    ).toEqual([
      "packages/ui/package.json: `svelte` is not on its deps allowlist",
      "packages/ui/package.json: `left-pad` is not on its deps allowlist",
      "packages/ui/package.json: `ai` is not on its dev allowlist",
    ]);
  });

  it("checks an alias by its target", () => {
    const found = check({
      dependencies: {
        ai: "npm:left-pad@1",
        "@fleetwright/ui": "workspace:@evil/own@*",
      },
      devDependencies: { svelte: "npm:@evil/pkg@2" },
    });
    expect(found.map((v) => v.split("`")[1])).toEqual([
      "left-pad",
      "@evil/own",
      "@evil/pkg",
    ]);
  });

  it.each(refused)("refuses the version %j", (spec) => {
    const found = check({ dependencies: { ai: spec } });
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("must name a bounded version range");
  });

  it("fails a manifest with no entry, wherever it is", () => {
    expect(check({}, "plugins/ui/package.json")).toEqual([
      'plugins/ui/package.json: no "plugins/ui" entry in docs/architecture/dependencies.json',
    ]);
  });

  it("fails a dependency table that is not an object", () => {
    expect(check({ dependencies: ["ai"] })).toEqual([
      "packages/ui/package.json: `dependencies` is not an object",
    ]);
  });
});

it.each(["1.2.3", "=1.2.3", "~1.2", "1.x", ">1 <=2 || ^3.0.0"])(
  "passes the bounded version %j",
  (spec) => {
    expect(check({ dependencies: { ai: spec } })).toEqual([]);
  },
);

it("passes this repository", () => {
  expect(checkDependencies(path.resolve(import.meta.dirname, "../.."))).toEqual(
    [],
  );
});
