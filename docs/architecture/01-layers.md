# Layers and repository layout

## Layout

```
crates/
  domain/              types and rules, no IO
  app/                 use cases and port traits
  server/              composition root: HTTP API and scheduler loop
  xtask/               repository checks, never shipped
plugins/
  forge-github/        one crate per plugin
  agent-claude/
  sandbox-ci/
  store-postgres/
packages/
  api-client/          TypeScript client generated from the OpenAPI contract
  ui/                  shared Svelte components
web/                   SvelteKit application
docs/architecture/     this blueprint and decision records
infra/                 deploy pipeline and OpenTofu
justfile               one entry point: `just check`
```

One Cargo workspace covers `crates/` and `plugins/`. One pnpm workspace covers
`web/` and `packages/`.

## Layers

| Layer | Location | Contains | May depend on |
|---|---|---|---|
| Domain | `crates/domain` | Tasks, runs, state machines, trace event types, domain errors | Nothing in the workspace |
| App | `crates/app` | Use cases, port traits, port data types, app errors | `domain` |
| Plugins | `plugins/*` | One implementation of one port each | `app`, `domain` |
| Server | `crates/server` | Wiring, HTTP handlers, scheduler loop, config | `app`, `domain`, every plugin |
| Tooling | `crates/xtask` | Repository checks run by `just check` | Nothing in the workspace |
| Packages | `packages/*` | Generated API client, shared components | Other packages, through public entry points |
| Web | `web/` | Pages and UI state | `packages/*` only |

## Rules

1. **Inward only.** A layer may depend only on the layers listed for it above.
2. **Plugins are strangers to each other.** No plugin depends on another plugin
   or on `server`.
3. **No IO in the core.** `domain` and `app` do not use database, HTTP, process,
   filesystem or clock libraries. Time and identifiers enter as arguments.
4. **Handlers are thin.** An HTTP handler parses input, calls one use case and
   maps the result. No business rules, no SQL.
5. **One composition root.** Only `crates/server` constructs plugins and lists
   them. See [04-plugins.md](04-plugins.md).
6. **The web app talks to the API only** through `packages/api-client`. SvelteKit
   server routes hold no business logic and never call a model provider.
7. **Packages expose one entry point.** `web/` imports `@fleetwright/ui`, never a
   file inside it.

## How this is enforced

- Rust: each layer is a crate, so a forbidden import does not compile unless
  someone adds the dependency to a manifest. `cargo xtask deps` then compares
  every manifest against [dependencies.toml](dependencies.toml) and fails on
  anything not listed.
- TypeScript: lint boundary rules for `web/` and `packages/`.
- Changing `dependencies.toml` needs a decision record and the owner's approval.

## Languages

| Area | Language | Notes |
|---|---|---|
| `crates/`, `plugins/` | Rust | `unsafe` forbidden, warnings are errors |
| `web/`, `packages/` | TypeScript, strict | `any` banned |
| SQL | Checked against the schema at build time | In the store plugin only |
| `infra/` | OpenTofu | |

No other language enters the repository without a decision record.
