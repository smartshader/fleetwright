# Enforcement

Agents take the fastest route to a green build. Each rule below is paired with
the mechanism that makes the fastest route the correct one. Lint rules came
with #4. The `xtask` checks and build tools are defined in
[decision 0009](decisions/0009-build-tooling.md).

**Status:** *Automated* fails the build or CI. *Review* relies on the reviewer
and is listed so nobody assumes a check exists.

## Structure

| Rule | Mechanism | Status |
|---|---|---|
| Layers depend inward only | Crate boundaries, plus `cargo xtask deps` | Automated |
| Plugins do not depend on each other or on `server` | Same check | Automated |
| No IO libraries in `domain` or `app` | External allowlist per crate in `dependencies.toml` | Automated |
| `web/` uses packages only through entry points | Lint boundary rules | Automated |
| SQL only in the store plugin | Check that only that crate depends on the database library | Automated |
| Handlers contain no business logic | | Review |
| SvelteKit server routes call no model provider | Lint rule banning provider imports under `web/` | Automated |

## Shortcuts

| Rule | Mechanism | Status |
|---|---|---|
| No new lint suppression (`#[allow]`, `@ts-ignore`, `eslint-disable`) | `cargo xtask diff`; approved lines are listed in `approved-suppressions.toml` with a reason | Automated |
| No placeholders (`todo!`, `unimplemented!`, stub bodies) | Lint | Automated |
| No commented-out code | No reliable tool | Review |
| No `unwrap` or `expect` outside tests and startup | Lint | Automated |
| No `unsafe` | Forbidden at the workspace level | Automated |
| No `any` in TypeScript | Lint | Automated |
| Tests are not removed or skipped | `cargo xtask diff` | Automated |
| Coverage does not drop | Deferred until a stable baseline exists | Review |
| Assertions are not loosened to make a test pass | | Review |
| No duplicated blocks | `jscpd` with a threshold | Automated |
| Function, file and complexity limits | Lint thresholds: 80 lines, 400 lines, complexity 15 | Automated |
| Public items are documented | Missing-docs lint | Automated |
| Typed errors only | Lint banning catch-all error types in `domain`, `app`, plugins | Automated |

## Change control

| Rule | Mechanism | Status |
|---|---|---|
| Protected paths change only when the issue asks for exactly that | Agent instructions, and the owner's review at merge | Review |
| Nothing reaches `main` without a pull request and a passing `check` | Branch protection on `main`, for administrators too | Automated |
| Every pull request is reviewed by a second model before merge | The reviewer bot; see [09-process.md](09-process.md) | Review |
| The owner merges pull requests that touch a protected path, whose issue is labelled `review: careful`, that come from anyone other than the owner or the owner's agents, or whose description says the owner merges them | Bot instructions; see [decision 0011](decisions/0011-orca-bots-and-merge-gate.md) | Review |
| One task, one pull request, one component | `cargo xtask diff`. `crates/app` may change alongside the one component that needs a new use case; docs and tests may sit alongside | Automated |
| Diff size cap | `cargo xtask diff`: 600 changed lines, lock files and generated files excluded | Automated |
| New dependency needs approval | `cargo xtask deps`; `dependencies.toml` is a protected path | Automated |
| Dependency licences and advisories | `cargo-deny` and `pnpm audit` | Automated |
| Breaking API contract changes | Contract diff against `main` | Automated |
| Conventional commits, sign-off, AI disclosure trailer | `cargo xtask commits` | Automated |
| New crate, dependency or migration has a decision record | `cargo xtask records` | Automated |
| New port or port operation has a decision record | | Review |

## Protected paths

`.github/`, `docs/architecture/`, `infra/`, `justfile`, lint and format
configuration, `dependencies.toml`, `approved-suppressions.toml`, `AGENTS.md`
files, database migrations, `README.md`, `CONTRIBUTING.md`, `LICENSE`.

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
