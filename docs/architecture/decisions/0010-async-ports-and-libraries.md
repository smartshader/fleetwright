# 0010: Async ports and approved libraries

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #39

## Context

Issue #6 stopped because the allowlist approved no libraries for plugins and
nothing said whether ports are async. Every implementation issue would have
stopped the same way.

## Decision

**Ports that do IO are async:** `ForgePort`, `SandboxPort` and `StorePort`.
`AgentPort` is synchronous because it is pure.

**Async traits use `async-trait`**, so plugins can be held as
`Arc<dyn Port>` in the registry.

**The runtime is Tokio, and only plugins and `server` depend on it.**
`crates/app` stays runtime-free: its conformance suites are plain async
functions, and the plugin's own tests supply the runtime. `domain` has no
async code at all.

**Approved libraries** are listed per crate in
[dependencies.json](../dependencies.json). In short:

| Crate | Libraries |
|---|---|
| `domain` | `serde`, `thiserror`, `uuid`, `time` |
| `app` | The above, plus `async-trait` and `futures` |
| `store-postgres` | `sqlx`, `tokio`, `serde_json` |
| `forge-github`, `sandbox-ci` | `reqwest`, `serde_json`; the forge also `hmac`, `sha2`, `hex` for signatures |
| `agent-claude` | `serde_json` |
| `server` | `tokio`, `axum`, `tower-http`, `utoipa`, `toml`, `tracing` |

Test-only libraries are listed separately as `dev`. A crate may use a library
only if its own entry lists it.

**Store specifics:**

- `sqlx` with compile-time checked queries, using the committed cache in
  `plugins/store-postgres/.sqlx/`. `just check` verifies the cache is current.
- Migrations live in `plugins/store-postgres/migrations/`.
- Conformance tests run against the database in `TEST_DATABASE_URL`. CI and
  the agent runner provide a throwaway Postgres. Locally, `just db` starts
  one in a container.

**Conformance suites and fakes** live in `crates/app` behind a `conformance`
feature, so plugins can call them from tests without the core depending on
test code in normal builds.

## Consequences

- Implementation issues can proceed without asking for each library.
- A broad allowlist up front means less friction and slightly less scrutiny
  per library. Anything outside it still needs a decision record.
- The core cannot use Tokio utilities such as timers or channels. Time enters
  as an argument, as the blueprint already requires.

## Alternatives considered

- **Native async functions in traits, no `async-trait`:** not usable behind
  `dyn` without extra machinery.
- **Approve libraries one issue at a time:** maximum scrutiny, but it stopped
  the line on the first plugin.
- **A live database for query checking in CI:** simpler setup, but builds then
  depend on a running database.
