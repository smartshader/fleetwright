// A change adds no lint suppression or duplication-ignore marker that is not on
// the approved list.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "smol-toml";
import { readChange } from "./change.ts";
import { comments, type Comment } from "./comments.ts";
import { git } from "./git.ts";

const approvedList = "docs/architecture/approved-suppressions.toml";
const code = /\.(?:[cm]?[jt]s|[jt]sx|svelte)$/i;
// The compiler takes the one that skips a whole file in any case.
const typeDirectives = ["@ts-ignore", "@ts-expect-error", "@ts-nocheck"];
// These can name the rules they switch off.
const namedDirectives = ["eslint-disable", "svelte-ignore"];

// Strings, punctuation and words, so that spacing makes no difference.
const settingTokens =
  /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[[\]{}:,]|[^\s[\]{}:,"']+|\S/g;
const turnsOff = /^\[?(["']?)(?:off|0)\1(?:[,\]]|$)/;

// `/* eslint some-rule: off */` sets rules from inside a file. Each rule it
// turns off is `eslint some-rule`. Any other setting keeps its value in the
// name, so approving one value does not approve another.
function inlineSettings(text: string): string[] {
  const [directive = ""] = text.trim().split(/\s-{2,}\s/);
  if (!/^eslint(?:\s|$)/.test(directive)) return [];
  const parts = directive.slice("eslint".length).match(settingTokens) ?? [];
  const starts: number[] = [];
  let depth = 0;
  parts.forEach((part, at) => {
    if (part === "[" || part === "{") depth += 1;
    if (part === "]" || part === "}") depth -= 1;
    if (depth === 0 && parts[at + 1] === ":") starts.push(at);
  });
  // Not written as `rule: value`: report it as it stands.
  if (starts[0] !== 0) return [directive.replace(/\s+/g, " ")];
  return starts.map((start, index) => {
    const name = (parts[start] ?? "").replace(/^(["'])(.*)\1$/, "$2");
    const value = parts.slice(start + 2, starts[index + 1]).join("");
    const setting = turnsOff.test(value) ? "" : `:${value.replace(/,$/, "")}`;
    return `eslint ${name}${setting}`;
  });
}

function commentRules({ text, block }: Comment): string[] {
  const lower = text.toLowerCase();
  const rules = typeDirectives.filter((name) => lower.includes(name));
  for (const directive of namedDirectives) {
    const at = text.indexOf(directive);
    if (at < 0) continue;
    const rest = text.slice(at + directive.length);
    // `--` starts the reason.
    const [list = ""] = rest.replace(/^-(?:next-)?line/, "").split("--");
    const names = list.split(/[\s,]+/).filter((name) => name !== "");
    rules.push(...(names.length > 0 ? names : [directive]));
  }
  if (block) rules.push(...inlineSettings(text));
  return rules;
}

// jscpd's ignore markers are matched anywhere in the text, strings included, so
// that no way of writing one slips past. Built in two parts to leave none here.
function markers(text: string): string[] {
  return ["start", "end"].flatMap((end) => {
    const marker = `jscpd:ignore-${end}`;
    return text.split(marker).slice(1).fill(marker);
  });
}

/** The rules `text` suppresses, once per occurrence; none if it cannot be parsed. */
export function suppressions(file: string, text: string): string[] | undefined {
  const found = comments(file, text);
  return found && [...found.flatMap(commentRules), ...markers(text)];
}

function count(items: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
}

/** How many occurrences the approved list covers, by file and rule. */
function approvals(root: string): Map<string, number> {
  const list = parse(readFileSync(path.join(root, approvedList), "utf8"));
  const entries = list["suppression"] ?? [];
  if (!Array.isArray(entries)) {
    throw new Error(`${approvedList}: write entries as [[suppression]]`);
  }
  const keys = entries.map((entry, index) => {
    const fields = new Map<string, unknown>(
      Object.entries(typeof entry === "object" ? entry : {}),
    );
    const [file, rule] = ["file", "rule", "reason"].map((key) => {
      const value = fields.get(key);
      if (typeof value === "string" && value.trim() !== "") return value.trim();
      throw new Error(
        `${approvedList}: entry ${String(index + 1)} needs a non-empty \`${key}\``,
      );
    });
    return JSON.stringify([file, rule]);
  });
  return count(keys);
}

/** Checks the change in the repository at `root`. */
export function checkSuppressions(root: string): string[] {
  const { base, files } = readChange(root);
  const approved = approvals(root);
  return files
    .filter(({ path: file }) => code.test(file))
    .flatMap(({ path: file, isNew }) => {
      const now = path.join(root, file);
      if (!existsSync(now)) return [];
      const after = suppressions(file, readFileSync(now, "utf8"));
      if (after === undefined) {
        return [`${file}: cannot be parsed, so it cannot be checked`];
      }
      // An unreadable earlier version excuses nothing.
      const text = isNew ? "" : git(root, ["show", `${base}:${file}`]);
      const before = count(suppressions(file, text) ?? []);
      return [...count(after)]
        .filter(
          ([rule, times]) =>
            times > (before.get(rule) ?? 0) &&
            times > (approved.get(JSON.stringify([file, rule])) ?? 0),
        )
        .map(
          ([rule]) =>
            `${file}: new suppression not in approved-suppressions.toml: \`${rule}\``,
        );
    });
}
