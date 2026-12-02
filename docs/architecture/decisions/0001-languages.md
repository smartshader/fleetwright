# 0001: Languages

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #1

## Context

Agents will write most of the code. A strict compiler is the cheapest guardrail
there is, and every extra language adds a set of rules to maintain.

## Decision

- Rust for the backend: `crates/` and `plugins/`.
- Strict TypeScript for `web/` and `packages/`, with SvelteKit for the UI.
- SQL only in the store plugin, checked against the schema at build time.
- OpenTofu for `infra/`.
- No Python. Evaluation and scorecard work, when it comes, is written in Rust.

## Consequences

- Layering is enforced by crate boundaries at compile time.
- Rust builds are slower than some alternatives, so agent loops are slower.
- Model training is out of scope. If tuning is ever wanted, it goes through a
  managed cloud service, not code in this repository.

## Alternatives considered

- **Go for the backend:** faster builds, but a weaker type system catches less.
- **Python for evals:** unnecessary without training, and its typing is weaker.
