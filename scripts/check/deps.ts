// Every `package.json` agrees with `docs/architecture/dependencies.json` and
// takes its dependencies from the registry or the workspace, at a bounded version.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { git } from "./git.ts";

const allowlist = "docs/architecture/dependencies.json";
// The allowlist lists each manifest table may draw from.
const tables = {
  dependencies: ["deps"],
  optionalDependencies: ["deps"],
  devDependencies: ["dev"],
  peerDependencies: ["deps", "dev"],
};
// Accepting only bounded ranges refuses `*`, tags, paths, git and URL sources.
// Each `||` alternative is one version (exact, partial, `^` or `~`), a hyphen
// range, or a floor then a ceiling (`>=1 <3`). A lone `>=` admits every later
// release and a lone `<` every earlier one, so neither passes.
const version = String.raw`v?\d+(\.(\d+|[xX*]))*(-[\w.-]+)?(\+[\w.-]+)?`;
const single = String.raw`([\^~=]\s*)?${version}`;
const hyphen = String.raw`${version}\s+-\s+${version}`;
const between = String.raw`>=?\s*${version}\s+<=?\s*${version}`;
const alternative = String.raw`\s*(${single}|${hyphen}|${between})\s*`;
const range = new RegExp(String.raw`^${alternative}(\|\|${alternative})*$`);

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The JSON object in `text`, read from `file`; throws if it holds none. */
export function parseObject(file: string, text: string): Json {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new Error(`cannot read ${file}`, { cause });
  }
  if (!isObject(value)) throw new Error(`${file} is not a JSON object`);
  return value;
}

function readObject(file: string): Json {
  return parseObject(file, readFileSync(file, "utf8"));
}

/** The package a spec installs under `name`, and whether its source is allowed. */
function resolve(name: string, spec: string): { name: string; ok: boolean } {
  const [, protocol, rest = spec] = /^(npm|workspace):(.*)$/s.exec(spec) ?? [];
  const [, alias, aliased = ""] =
    /^(@?[^@:/]+(?:\/[^@:/]+)?)@(.*)$/.exec(rest) ?? [];
  if (protocol === "npm") {
    const target = alias ?? rest.replace(/(?!^)@.*$/s, "");
    return { name: target, ok: range.test(aliased) };
  }
  if (protocol === "workspace") {
    const wanted = alias === undefined ? rest : aliased;
    return {
      name: alias ?? name,
      ok: /^[*^~]$/.test(wanted) || range.test(wanted),
    };
  }
  return { name, ok: range.test(spec) };
}

/** The packages a manifest's text depends on, an alias read as its target. */
export function dependencyNames(file: string, text: string): Set<string> {
  if (text.trim() === "") return new Set();
  const manifest = parseObject(file, text);
  return new Set(
    Object.keys(tables).flatMap((table) => {
      const listed = manifest[table];
      if (!isObject(listed)) return [];
      return Object.entries(listed).map(
        ([key, spec]) =>
          resolve(key, typeof spec === "string" ? spec : "").name,
      );
    }),
  );
}

function checkManifest(label: string, manifest: Json, entry: Json): string[] {
  const found: string[] = [];
  for (const [table, lists] of Object.entries(tables)) {
    const listed: unknown[] = lists.flatMap((list) => {
      const names = entry[list];
      if (!Array.isArray(names)) {
        throw new Error(`${allowlist}: an entry needs a \`${list}\` array`);
      }
      return names as unknown[];
    });
    const dependencies = manifest[table] ?? {};
    if (!isObject(dependencies)) {
      found.push(`${label}: \`${table}\` is not an object`);
      continue;
    }
    for (const [key, spec] of Object.entries(dependencies)) {
      const { name, ok } = resolve(key, typeof spec === "string" ? spec : "");
      if (!listed.includes(name)) {
        found.push(
          `${label}: \`${name}\` is not on its ${lists.join(" or ")} allowlist`,
        );
      }
      if (!ok) {
        found.push(
          `${label}: \`${key}\` must name a bounded version range, not ${JSON.stringify(spec)}; \`*\`, tags, paths, git and URL sources are refused`,
        );
      }
    }
  }
  return found;
}

/** Checks every manifest git does not ignore in the repository at `root`. */
export function checkDependencies(root: string): string[] {
  const allowed = readObject(path.join(root, allowlist));
  const manifests = git(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ])
    .split("\0")
    .filter((file) => path.basename(file) === "package.json")
    .filter((file) => existsSync(path.join(root, file)));
  if (!manifests.includes("package.json")) {
    throw new Error(`no package.json found at the root of ${root}`);
  }
  return manifests.flatMap((file) => {
    const entry = allowed[path.posix.dirname(file)];
    if (!isObject(entry)) {
      return [
        `${file}: no "${path.posix.dirname(file)}" entry in ${allowlist}`,
      ];
    }
    return checkManifest(file, readObject(path.join(root, file)), entry);
  });
}
