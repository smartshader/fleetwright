# AGENTS.md

Instructions for every coding agent in this repository. Short form; the
[architecture blueprint](docs/architecture/README.md) is the full version and
wins on any conflict.

## Before you start

1. Read [docs/architecture/README.md](docs/architecture/README.md), then the
   files it lists that apply to your component.
2. Read the `AGENTS.md` in the directory you work in.
3. Work on one issue only. **One task, one pull request, one component.**

## Rules

- **Layers point inward.** `domain` ← `app` ← `plugins/*` ← `server`. `web/`
  uses `packages/*` only. See [01-layers.md](docs/architecture/01-layers.md).
- **Plugins are strangers.** No plugin depends on another plugin or on
  `server`. Only `crates/server` constructs plugins.
- **No IO in the core.** `domain` and `app` take time and identifiers as
  arguments.
- **No new structure without a decision record.** A new crate, port, table,
  dependency or rule: stop and say so on the issue instead of writing it.
  `cargo xtask records` fails a new crate, dependency or migration unless the
  change adds a record or a commit message cites one, as in `decision 0009`.
- **No shortcuts.** No `unsafe`. No `unwrap` or `expect` outside tests and
  server startup. No new lint suppressions, placeholders, commented-out code or
  `any`. Do not remove, skip or weaken tests.
- **Typed errors only.** See [06-errors.md](docs/architecture/06-errors.md).
- **Protected paths** need the owner's approval: `.github/`,
  `docs/architecture/`, `infra/`, `justfile`, lint and format configuration,
  `AGENTS.md` files, migrations, `README.md`, `CONTRIBUTING.md`, `LICENSE`.
  Do not edit them unless the issue asks for exactly that.

## When you finish

End your report on the issue with one line:

- `Status: complete` if every item under the issue's "Done when" is met.
- `Status: partial` if you delivered some of it. Say what is left.
- `Status: needs decision` if you changed nothing because a decision is
  needed. Say which.

Only a complete run closes the issue. Do not claim complete to keep things
moving; a partial run that says so is the right outcome when something is
missing.

## Before you open a pull request

- Run `just check`. It must pass.
- Conventional commit messages, `Signed-off-by`, and a `Co-Authored-By`
  trailer naming the agent and model. See [CONTRIBUTING.md](CONTRIBUTING.md).
- The description says which issue it closes and names the agent and model.

## Layout

| Path | What | Local rules |
|---|---|---|
| `crates/domain` | Types and rules, no IO | [AGENTS.md](crates/domain/AGENTS.md) |
| `crates/app` | Use cases and port traits | [AGENTS.md](crates/app/AGENTS.md) |
| `crates/server` | Composition root, HTTP API, scheduler | [AGENTS.md](crates/server/AGENTS.md) |
| `crates/xtask` | Repository checks, never shipped | See [decision 0009](docs/architecture/decisions/0009-build-tooling.md) |
| `plugins/*` | One port implementation per crate | `plugins/<name>/AGENTS.md` |
| `packages/api-client` | Generated API client | [AGENTS.md](packages/api-client/AGENTS.md) |
| `packages/ui` | Shared Svelte components | [AGENTS.md](packages/ui/AGENTS.md) |
| `web/` | SvelteKit application | [AGENTS.md](web/AGENTS.md) |
| `infra/` | Deploy pipeline and OpenTofu | [AGENTS.md](infra/AGENTS.md) |
