# 0003: Plugins are compiled in

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #1

## Context

Forges, agents, sandboxes and stores must be swappable, and more kinds of
extension will come. The MVP has to stay simple.

## Decision

A plugin is a crate that implements one port and exposes one `register`
function. Plugins are linked into the server binary and selected by
configuration. Each extension point has a conformance suite. There is no
dynamic loading.

## Consequences

- Adding a plugin means a new release of the server.
- Third parties cannot ship plugins yet.
- Ports pass plain data, so moving a plugin out of process later does not
  change the core.

## Alternatives considered

- **Out-of-process plugins now:** more flexible, but a protocol, versioning and
  process supervision are a lot to build before the product exists.
- **WebAssembly plugins:** attractive isolation, same objection.
