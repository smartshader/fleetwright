# 0006: Plain Postgres, hosted on Neon to start

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #1

## Context

The product needs one relational store and a queue. It must also be
self-hostable, so it cannot depend on one provider's extras.

## Decision

Postgres is the only store. The task queue is a table claimed with row locking.
Hosting starts on Neon's free tier. The store plugin uses plain Postgres
features only.

## Consequences

- No separate queue or cache to run.
- Moving provider, or self-hosting, is a connection string change.
- Provider features such as database branching may be used by CI tooling, but
  never by product code.

## Alternatives considered

- **A backend-as-a-service:** bundles auth and storage the Rust backend does
  not need, and encourages provider-specific code.
- **SQLite on the server's disk:** simplest of all, but awkward once more than
  one server instance exists.
- **A dedicated queue:** more moving parts than the MVP's volume justifies.
