# Fleetwright architecture blueprint

This directory fixes the shape of the system. Every change, by a person or an
agent, is judged against it. It is a protected path: changes here need the
repository owner's approval.

Fleetwright turns issues into pull requests using the coding agent a team
already pays for. The MVP does exactly that and nothing more: issue in, pull
request out.

The move from Rust to TypeScript is under way (issues #57 to #68, then the rest
of #42). See [decision 0012](decisions/0012-typescript-only.md).

## Read in this order

| File | What it settles |
|---|---|
| [01-layers.md](01-layers.md) | The layers, the repository layout, and which code may depend on which |
| [02-domain.md](02-domain.md) | Tasks, runs and their state machines |
| [03-ports.md](03-ports.md) | The interfaces between the core and the outside world |
| [04-plugins.md](04-plugins.md) | How plugins are written, registered and tested |
| [05-data.md](05-data.md) | Tables and which code may read or write them |
| [06-errors.md](06-errors.md) | Error types per layer and how they cross boundaries |
| [07-trace-events.md](07-trace-events.md) | The event schema for everything an agent does |
| [08-enforcement.md](08-enforcement.md) | Every rule and the check that enforces it |
| [09-process.md](09-process.md) | How work flows: automatic starts, issue types, model routing, review, merging, decision records |
| [dependencies.json](dependencies.json) | The dependency allowlist that CI checks |
| [approved-suppressions.toml](approved-suppressions.toml) | Lint suppressions the owner has approved |
| [decisions/](decisions/) | Decision records |

## Principles

1. **Dependencies point inward.** The core knows nothing about GitHub, Postgres,
   Claude or HTTP. Those live in plugins.
2. **The fastest route must be the correct route.** If a rule matters, a build
   or CI check enforces it. Rules that rely on memory get broken.
3. **Design before code.** New structure (a package, port, table or dependency)
   starts as a decision record, not as a pull request full of code.
4. **Keep it small.** The MVP has no gateway, no routing, no budgets and no
   policy engine. Later components are named here so they have a place to go,
   but they have no code.
5. **Plain data at the edges.** Ports take and return plain data, so a plugin
   can later move out of process without changing the core.

## Scope

**In the MVP:** forge plugin (GitHub), agent plugin (Claude Code), sandbox
plugin (CI jobs), store plugin (Postgres), a minimal scheduler, an API server
and a small web UI.

**Named but not built:** intake, evaluator, notifier and gateway ports;
analytics; more forges, agents and sandboxes; out-of-process plugins.
