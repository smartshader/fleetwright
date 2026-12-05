# 0012: TypeScript only

- **Status:** Accepted
- **Date:** 2026-12-05
- **Issue:** #56

Supersedes [0001](0001-languages.md), the Rust layers and manifests of
[0002](0002-monorepo-and-layers.md), and the plugin-as-crate wording of
[0003](0003-compiled-in-plugins.md).

## Context

Fleetwright is a small, personal proof of concept, and development speed
matters most. Two stacks mean two toolchains and two sets of rules, and slow
Rust builds slow every agent run. Nothing is in production.

## Decision

- Strict TypeScript everywhere: core, server, plugins, packages, web and
  repository checks. SQL only in the store plugin. OpenTofu for `infra/`. No
  Python.
- One pnpm workspace: `core/domain`, `core/app`, `server/`, `plugins/*`,
  `packages/*` and `web/`. Repository checks live in `scripts/check/`.
- The layers and the inward dependency rule of 0002 stay. Manifests are still
  checked against the dependency allowlist.
- A plugin is a workspace package that implements one port, exposes one
  `register` function and is imported statically by the server. Configuration
  selects it. There is no dynamic loading.
- The Rust is removed first, then ported from git history.
- Rust can come back through a new record if a measured bottleneck calls for
  it.

## Consequences

- One toolchain, and shorter agent loops.
- Layers are no longer held by the compiler. They rest on tools whose
  configuration can switch them off, so that configuration is protected.
- Until the port is done, code and some checks are missing from `main`.

## Alternatives considered

- **Keep Rust:** stronger compile-time guarantees, but slower to build with.
- **Port alongside and delete the Rust last:** no gap, but both toolchains and
  transition rules for the whole port.
- **One TypeScript package with folder conventions:** less setup, but
  conventions are what agents break.
