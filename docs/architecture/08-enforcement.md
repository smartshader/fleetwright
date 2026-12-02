# Enforcement

Agents take the fastest route to a green build. Each rule below is paired with
the mechanism that makes the fastest route the correct one. The checks are
implemented in issue #4.

**Status:** *Automated* fails the build or CI. *Review* relies on the reviewer
and is listed so nobody assumes a check exists.

## Structure

| Rule | Mechanism | Status |
|---|---|---|
| Layers depend inward only | Crate boundaries, plus manifests compared to `dependencies.toml` | Automated |
| Plugins do not depend on each other or on `server` | Same check | Automated |
| No IO libraries in `domain` or `app` | External allowlist per crate in `dependencies.toml` | Automated |
| `web/` uses packages only through entry points | Lint boundary rules | Automated |
| SQL only in the store plugin | Check that only that crate depends on the database library | Automated |
| Handlers contain no business logic | | Review |
| SvelteKit server routes call no model provider | Lint rule banning provider imports under `web/` | Automated |

## Shortcuts

| Rule | Mechanism | Status |
|---|---|---|
| No new lint suppression (`#[allow]`, `@ts-ignore`, `eslint-disable`) | Diff check; an approved line carries a reason and is listed in a tracked file | Automated |
| No placeholders (`todo!`, `unimplemented!`, stub bodies) | Lint | Automated |
| No commented-out code | Lint | Automated |
| No `unwrap` or `expect` outside tests and startup | Lint | Automated |
| No `unsafe` | Forbidden at the workspace level | Automated |
| No `any` in TypeScript | Lint | Automated |
| Tests are not removed, skipped or weakened | Diff check on removed tests and skip markers; coverage may not drop | Automated |
| Assertions are not loosened to make a test pass | | Review |
| No duplicated blocks | Duplication check with a threshold | Automated |
| Function, file and complexity limits | Lint thresholds | Automated |
| Public items are documented | Missing-docs lint | Automated |
| Typed errors only | Lint banning catch-all error types in `domain`, `app`, plugins | Automated |

## Change control

| Rule | Mechanism | Status |
|---|---|---|
| Protected paths need the owner's approval | Code owners and branch protection | Automated |
| Every merge is approved by a person | Branch protection on `main` | Automated |
| One task, one pull request, one component | Check that a pull request touches one component, with docs and tests allowed alongside | Automated |
| Diff size cap | Check on changed lines, generated files excluded | Automated |
| New dependency needs approval | `dependencies.toml` is a protected path | Automated |
| Dependency licences and advisories | Dependency audit in CI | Automated |
| Breaking API contract changes | Contract diff against `main` | Automated |
| Conventional commits, sign-off, AI disclosure trailer | Commit check | Automated |
| New crate, port, table or dependency has a decision record | Check that the pull request adds or cites a record when those files change | Automated |

## Protected paths

`.github/`, `docs/architecture/`, `infra/`, `justfile`, lint and format
configuration, `dependencies.toml`, the list of approved lint suppressions,
`AGENTS.md` files, database migrations, `README.md`, `CONTRIBUTING.md`,
`LICENSE`.

## One command

`just check` runs everything above that can run locally. Agents run it before
opening a pull request. CI runs the same command, so a local pass means a CI
pass.

## Adding or relaxing a rule

Both need a decision record. A rule with no mechanism is marked *Review* here,
not left unlisted.
