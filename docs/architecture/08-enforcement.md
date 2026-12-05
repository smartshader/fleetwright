# Enforcement

Agents take the fastest route to a green build. Each rule below is paired with
the mechanism that makes the fastest route the correct one. The checks and
tools are defined in [decision 0013](decisions/0013-typescript-tooling.md).
While the move to TypeScript is under way, a rule whose check has not been
ported rests on review.

**Status:** *Automated* fails the build or CI. *Review* relies on the reviewer
and is listed so nobody assumes a check exists.

## Structure

| Rule | Mechanism | Status |
|---|---|---|
| Layers depend inward only | dependency-cruiser, plus the dependency check | Automated |
| Plugins do not depend on each other or on `server` | Same checks | Automated |
| No IO, clock or randomness in `domain` or `app` | dependency-cruiser, the allowlist per package, lint, and core compiled without Node or DOM types | Automated |
| `web/` uses packages only through entry points | Lint boundary rules and dependency-cruiser | Automated |
| SQL only in the store plugin | Only that package may depend on the database libraries | Automated |
| Queries are typed and migrations match the schema | Type check, and migration generation must change nothing | Automated |
| State changes only through transitions | Private read-only fields and the type check | Automated |
| Stored and received data is validated | Zod schemas | Review |
| Handlers contain no business logic | | Review |
| No code calls a model provider | Lint and dependency-cruiser ban provider packages | Automated |

## Shortcuts

| Rule | Mechanism | Status |
|---|---|---|
| No new lint suppression (`eslint-disable`, `@ts-ignore`, `svelte-ignore`, `jscpd:ignore`) | Diff check; approved lines are listed in `approved-suppressions.toml` with a reason | Automated |
| No placeholders (TODO comments, stub bodies) or debugging leftovers | Lint | Automated |
| No commented-out code | No reliable tool | Review |
| No `any`, unsafe values or non-null assertions | Strict type check and type-aware lint | Automated |
| No floating promises or unhandled switch cases | Type-aware lint | Automated |
| Tests are not removed, skipped or focused | Diff check | Automated |
| Coverage does not drop | Deferred until a stable baseline exists | Review |
| Assertions are not loosened to make a test pass | | Review |
| No duplicated blocks | `jscpd` with a threshold | Automated |
| Function, file and complexity limits | Lint thresholds: 80 lines, 400 lines, complexity 15 | Automated |
| Public items are documented | JSDoc lint rule | Automated |
| Typed errors only | Lint: only error classes are thrown, no `new Error` in `core/` and plugins | Automated |

## Change control

| Rule | Mechanism | Status |
|---|---|---|
| Protected paths change only when the issue asks for exactly that | Agent instructions, and the owner's review at merge | Review |
| Nothing reaches `main` without a pull request and a passing `check` | Branch protection on `main`, for administrators too | Automated |
| Every pull request is reviewed by a second model before merge | The reviewer bot; see [09-process.md](09-process.md) | Review |
| The owner merges pull requests that touch a protected path, whose issue is labelled `review: careful`, that come from anyone other than the owner or the owner's agents, or whose description says the owner merges them | Bot instructions; see [decision 0011](decisions/0011-orca-bots-and-merge-gate.md) | Review |
| One task, one pull request, one component | Diff check. `core/app` may change alongside the one component that needs a new use case; docs and tests may sit alongside | Automated |
| Diff size cap | Diff check: 600 changed lines, lock files and generated files excluded | Automated |
| New dependency needs approval | Dependency check; `dependencies.json` is a protected path | Automated |
| No `*` versions or git and URL sources | Dependency check | Automated |
| Dependency licences and advisories | `pnpm audit`; `cargo-deny` too until the move removes the Rust | Automated |
| Breaking API contract changes | Contract diff against `main`; a stale contract or client also fails | Automated |
| Conventional commits, sign-off, AI disclosure trailer | Commit check | Automated |
| New package, dependency or migration has a decision record | Record check | Automated |
| New port or port operation has a decision record | | Review |

## Protected paths

`.github/`, `docs/architecture/`, `infra/`, `justfile`, lint, format, type check
and dependency-cruiser configuration, `dependencies.json`,
`approved-suppressions.toml`, `AGENTS.md` files, database migrations,
`README.md`, `CONTRIBUTING.md`, `LICENSE`.

What protection means: an agent changes a protected path only when its issue
says so in as many words, under an "Allowed paths" heading or in the goal. The
repository has one owner, so there is no second approver; the owner's merge is
the approval, and a pull request that touches a protected path says so at the
top of its description. `.github/` is the exception: agents cannot push there
at all, so maintainers make those changes.

## One command

`just check` runs everything above that can run locally. Agents run it before
opening a pull request. CI runs exactly that command and nothing else, so a
local pass means a CI pass, and a new check never needs a workflow change.

## Adding or relaxing a rule

Both need a decision record. A rule with no mechanism is marked *Review* here,
not left unlisted.
