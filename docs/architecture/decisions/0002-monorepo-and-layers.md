# 0002: Monorepo with enforced layers

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #1

## Context

The product builds itself. Agents need one place to find everything and
boundaries they cannot cross by accident.

## Decision

One repository. Four Rust layers (`domain`, `app`, plugins, `server`) with
dependencies pointing inward, and a TypeScript side (`packages/`, `web/`) that
reaches the backend only through a generated client. Manifests are checked
against `dependencies.toml` in CI.

## Consequences

- A forbidden dependency fails the build or CI instead of relying on review.
- More crates and some ceremony for small changes.
- CI must build only what a change touches, or it becomes slow.

## Alternatives considered

- **Separate repositories per component:** boundaries by distance, but
  cross-cutting changes need several pull requests and agents lose context.
- **One crate with module conventions:** simpler, but conventions are exactly
  what agents break.
