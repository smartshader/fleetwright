# Layers and repository layout

## Layout

```
core/
  domain/              types and rules, no IO
  app/                 use cases and port interfaces
server/                composition root: HTTP API and scheduler loop
scripts/check/         repository checks, never shipped
plugins/
  forge-github/        one package per plugin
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

One pnpm workspace covers all of it. A package is named `@fleetwright/<its
directory>`.

## Layers

| Layer | Location | Contains | May depend on |
|---|---|---|---|
| Domain | `core/domain` | Tasks, runs, state machines, trace event types, domain errors | Nothing in the workspace |
| App | `core/app` | Use cases, port interfaces, port data types, app errors | `domain` |
| Plugins | `plugins/*` | One implementation of one port each | `app`, `domain` |
| Server | `server/` | Wiring, HTTP handlers, scheduler loop, config | `app`, `domain`, every plugin |
| Tooling | `scripts/check/` | Repository checks run by `just check` | Nothing in the workspace |
| Packages | `packages/*` | Generated API client, shared components | Other packages, through public entry points |
| Web | `web/` | Pages and UI state | `packages/*` only |

## Rules

1. **Inward only.** A layer may depend only on the layers listed for it above.
2. **Plugins are strangers to each other.** No plugin depends on another plugin
   or on `server`.
3. **No IO in the core.** `domain` and `app` do not use database, HTTP, process,
   filesystem or clock libraries, read the clock or make random values. Time and
   identifiers enter as arguments.
4. **Handlers are thin.** An HTTP handler parses input, calls one use case and
   maps the result. No business rules, no SQL.
5. **One composition root.** Only `server/` constructs plugins and lists
   them. See [04-plugins.md](04-plugins.md).
6. **The web app talks to the API only** through `packages/api-client`. SvelteKit
   server routes hold no business logic and never call a model provider.
7. **Packages expose one entry point.** `web/` imports `@fleetwright/ui`, never a
   file inside it. The one second entry point is `@fleetwright/app/conformance`,
   for tests only.

## How this is enforced

- dependency-cruiser fails an import that points outward, joins two plugins,
  skips an entry point or is not declared in the package's manifest.
- The dependency check compares every manifest with
  [dependencies.json](dependencies.json) and fails on anything not listed.
- Changing `dependencies.json` needs a decision record and the owner's approval.

## Languages

| Area | Language | Notes |
|---|---|---|
| `core/`, `server/`, `plugins/`, `web/`, `packages/`, `scripts/` | TypeScript, strict | `any` banned |
| SQL | Migrations generated from the typed schema | In the store plugin only |
| `infra/` | OpenTofu | |

No other language enters the repository without a decision record.
