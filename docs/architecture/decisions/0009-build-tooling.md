# 0009: Build tooling and repository checks

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #39

## Context

Issue #4 could only deliver lint rules. The remaining rules in
[08-enforcement.md](../08-enforcement.md) need tools and scripts that no
decision covered, and agents cannot push workflow files.

## Decision

**Repository checks are Rust, in `crates/xtask`.** It is a workspace member
that is never shipped. Checks run as `cargo xtask <check>` and are wired into
`just check`:

| Check | What it fails on |
|---|---|
| `deps` | A manifest that disagrees with [dependencies.toml](../dependencies.toml) |
| `diff` | New lint suppressions not on the approved list, removed or skipped tests, more than one component in a pull request, a diff over 600 changed lines (lock files and generated files excluded) |
| `records` | A new crate, dependency or migration with no decision record added or cited |
| `commits` | Commits that are not conventional, not signed off, or missing the AI disclosure trailer when an agent wrote them |

**Approved build tools:**

| Tool | Purpose |
|---|---|
| `cargo-deny`, with `deny.toml` | Rust licences, advisories and banned crates |
| `pnpm audit` | npm advisories |
| `jscpd` | Duplicated blocks, Rust and TypeScript |
| `sqlx-cli` | Keeping the store plugin's query cache in step |
| Prettier, ESLint with typescript-eslint and the Svelte plugin, svelte-check, Vitest | Already in use since #2; recorded here |

**Lint thresholds** chosen in #4 are accepted: 80 lines per function, 400 lines
per file, complexity 15.

**Approved suppressions** are listed in
`docs/architecture/approved-suppressions.toml`, one entry per line of code,
each with a reason.

**Two rules move to review-only** because no reliable tool exists or the check
is too fragile to trust yet: commented-out code, and coverage not dropping.
Removed and skipped tests are still caught by the `diff` check.

**`.github/` is changed by maintainers, not agents.** Agents cannot push
workflow files. The CI workflow runs one command, `just check`, so new checks
are added to the `justfile` and never need a workflow change.

## Consequences

- One more crate, but no new language: checks are typed and tested like
  product code.
- `just check` is the single definition of "passing", locally and in CI.
- Coverage can regress without CI noticing. Revisit when the codebase is large
  enough for a stable baseline.

## Alternatives considered

- **Shell or Node scripts for checks:** quick to write, but untyped, untested
  and a new language for build logic.
- **Separate CI jobs per check:** needs a workflow change for every new rule,
  which agents cannot make.
- **A coverage gate now:** flaky on a small codebase and easy to game.
