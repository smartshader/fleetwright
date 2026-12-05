# 0013: TypeScript tooling, checks, libraries and ports

- **Status:** Accepted
- **Date:** 2026-12-05
- **Issue:** #56

Supersedes [0009](0009-build-tooling.md) and
[0010](0010-async-ports-and-libraries.md), and the point of
[0005](0005-ai-sdk-ui-only.md) that a Rust API emits the stream format.

## Context

[0012](0012-typescript-only.md) makes the repository TypeScript only. Every
guarantee the compiler, Cargo and `xtask` gave needs a replacement, and
implementation issues need approved libraries.

## Decision

**All current repository checks are kept,** ported to TypeScript in
`scripts/check/`, tested, and run by `just check`:

| Check | What it fails on |
|---|---|
| Dependencies | A `package.json` that disagrees with the allowlist, a `*` version, or a git or URL source |
| Diff | New lint suppressions or duplication-ignore markers not on the approved list; removed, skipped or focused tests; more than one component; over 600 changed lines |
| Records | A new package, dependency or migration with no decision record added or cited |
| Commits | Commits that are not conventional, not signed off, or missing the AI disclosure trailer when an agent wrote them |

Lock files and generated output (`server/openapi.json`,
`packages/api-client/src/generated/` and Drizzle's `meta/` snapshots) do not
count toward the cap. `core/app` may change alongside one other component. The
one change that removes the Rust is exempt from the cap, the one-component rule
and the removed-test rule. The allowlist moves from TOML to `dependencies.json`
when its check is ported. Commented-out code and coverage stay review-only.

**Types and structure:**

- `strict` TypeScript and type-aware lint (typescript-eslint
  `strictTypeChecked`): no `any`, unsafe values, non-null assertions or
  floating promises, and exhaustive switches. Public items need doc comments.
- Lint thresholds: 80 lines per function, 400 lines per file, complexity 15.
- dependency-cruiser enforces layer direction, plugin isolation, package entry
  points and declared imports.
- `core/` does no IO: no Node built-ins or IO libraries, and no clock or
  randomness. Its source compiles with `lib: ["es2023"]` and `types: []`. That
  library still has `Date` and `Math.random`, so under `core/` ESLint's
  `no-restricted-globals` bans `Date` and `crypto`, and
  `no-restricted-properties` bans `Math.random`.
- State lives in classes with `private readonly` fields, changed only by
  transition methods. A validating `restore()` rebuilds stored state. `#`
  fields are not used: Vitest equality ignores them.
- Zod schemas validate stored and received data. Identifiers are UUID strings
  and times are whole milliseconds.
- Errors are thrown as `DomainError`, `PortError` (with a `kind`) or
  `AppError`. Throwing anything else, or `new Error` in `core/` and plugins, is
  a lint error. The server maps errors to HTTP in one place.

**Ports** are interfaces. `ForgePort`, `SandboxPort` and `StorePort` return
promises; `AgentPort` is synchronous because it is pure. Conformance suites are
Vitest suites exported from `@fleetwright/app/conformance` beside in-memory
fakes, and only tests import them.

**Runtime.** Node 24 runs the TypeScript directly (type stripping, with
`erasableSyntaxOnly`) and `tsc --noEmit` checks it. The backend has no build
step. Server configuration is JSON.

**Store.** Drizzle with `pg`: typed queries and generated SQL migrations in
`plugins/store-postgres/migrations/`. `just check` fails if generating would
change anything. Claiming uses `FOR UPDATE SKIP LOCKED`. Conformance runs
against the database in `TEST_DATABASE_URL`, with a pool of at least 8
connections so the claim race is exercised. `just db` starts one locally.

**API.** Hono with `@hono/zod-openapi`. The OpenAPI contract is committed, and
`openapi-typescript` and `openapi-fetch` make the client from it. A stale
contract or client, or a breaking change against `main`, fails `just check`.
Run events are streamed with the `ai` package's UI message stream helpers. No
code calls a model provider through the SDK or a provider package.

**Libraries** are approved per package in the dependency allowlist. Listed
means allowed, not required. Build tools are Prettier, ESLint with
typescript-eslint and the Svelte and JSDoc plugins, svelte-check, Vitest,
dependency-cruiser, jscpd, `pnpm audit`, drizzle-kit and openapi-typescript.
`smol-toml` reads the approved suppressions list.

**`.github/` is changed by maintainers, not agents.** CI runs only
`just check`, so a new check never needs a workflow change.

## Consequences

- Queries are typed but no longer proven against a live schema at build time.
- A port's errors are not visible in its signature.
- "No secrets in error reasons" rests on review.

## Alternatives considered

- **Fewer, simpler checks:** quicker to port, but agent changes lose limits.
- **`Result` values instead of throwing:** visible errors, but more code.
- **Kysely:** closer to SQL, but schema and migrations are kept separately.
- **A build step or `tsx`:** one more moving part that Node no longer needs.
