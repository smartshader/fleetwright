// Every commit since `main` has a conventional subject and a sign-off, and one
// an agent wrote names the agent and model in a `Co-Authored-By` trailer.
import { base, git } from "./git.ts";

const types =
  "build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test".split("|");
const conventional = new RegExp(
  `^(${types.join("|")})(\\([^() ]+\\))?!?: .*\\S`,
);
// A bot account, or an email domain coding agents commit from.
const agent = /\[bot\]|@(anthropic|openai)\.com>/i;
// The disclosure names an agent and its model, with an optional email, either as
// `Agent name (model-id)`, the id hyphenated with a digit, or as a display name
// holding a version number, like `Claude Opus 5.5`. Brackets would be a bot name.
const withId = String.raw`[^<>()]*[A-Za-z][^<>()]*\s\((?=[^()]*\d)[a-z][a-z0-9]*-[a-z0-9.-]+\)`;
const versioned = String.raw`[A-Za-z][^<>\[\]]*\s\d+(\.\d+)*(\s[^<>\[\]]*)?`;
const disclosure = new RegExp(
  String.raw`^(${withId}|${versioned})(\s*<[^<>]*>)?$`,
);
const format =
  "--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%s%x00%(trailers:only,unfold)";

function problems(
  subject: string,
  people: readonly string[],
  trailers: string,
): string[] {
  const has = (key: string, value: RegExp): boolean =>
    trailers.split("\n").some((line) => {
      const [name = "", ...rest] = line.split(":");
      return (
        name.trim().toLowerCase() === key && value.test(rest.join(":").trim())
      );
    });
  const found: string[] = [];
  if (!conventional.test(subject)) {
    found.push(
      `subject is not a conventional commit (\`type(scope): description\`, type one of ${types.join(", ")}): ${JSON.stringify(subject)}`,
    );
  }
  if (!has("signed-off-by", /\S/)) {
    found.push("no `Signed-off-by` trailer; commit with `git commit -s`");
  }
  if (people.some((p) => agent.test(p)) && !has("co-authored-by", disclosure)) {
    found.push(
      "written by an agent but no `Co-Authored-By` trailer names the agent and model, as in `Claude Code (claude-opus-5-5)` or `Claude Opus 5.5`",
    );
  }
  return found;
}

/**
 * Checks the commits since the base in the repository at `root`. Merge commits
 * are left out: GitHub writes them, not the contributor.
 */
export function checkCommits(root: string): string[] {
  const range = `${base(root)}..HEAD`;
  const log = git(root, [
    "log",
    "-z",
    "--no-merges",
    "--no-show-signature",
    format,
    range,
  ]);
  const fields = log.split("\0");
  const found: string[] = [];
  for (let at = 0; at + 4 < fields.length; at += 5) {
    const [id = "", author = "", committer = "", subject = "", trailers = ""] =
      fields.slice(at, at + 5);
    for (const problem of problems(subject, [author, committer], trailers)) {
      found.push(`${id.slice(0, 12)}: ${problem}`);
    }
  }
  return found;
}
