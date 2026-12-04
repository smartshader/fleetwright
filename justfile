# Fleetwright: one entry point. `just check` runs every rule that can run
# locally; CI runs the same command. See docs/architecture/08-enforcement.md.

set shell := ["bash", "-euo", "pipefail", "-c"]

# Run every local check: format, lint, type check and tests for both stacks.
default: check

# Repository checks, then format, lint and test the Rust and TypeScript stacks.
check: xtask audit duplication rust-fmt-check rust-lint rust-test ts-fmt-check ts-lint ts-typecheck ts-test

# Rewrite files to the expected formatting in both stacks.
fmt: install
    cargo fmt --all
    pnpm format

# Install TypeScript dependencies exactly as locked.
install:
    pnpm install --frozen-lockfile

# Repository checks in crates/xtask: dependency allowlist, diff rules against
# main, decision records and commit messages. See
# docs/architecture/decisions/0009-build-tooling.md.
xtask:
    cargo xtask deps
    cargo xtask diff
    cargo xtask records
    cargo xtask commits

# Advisories, bans and sources of Rust dependencies (deny.toml), then npm
# advisories. cargo-deny is pinned to a version that builds on rustc 1.89.
audit: install
    command -v cargo-deny >/dev/null || cargo install cargo-deny --locked --version 0.21.0
    cargo deny check advisories bans sources
    pnpm audit

# Duplicated blocks in Rust and TypeScript (.jscpd.json): no clone that main
# does not already have.
duplication: install
    pnpm duplication --baseline-from-ref "$(git merge-base origin/main HEAD 2>/dev/null || git merge-base main HEAD)" --fail-on-new-clones=0

# Rust: formatting.
rust-fmt-check:
    cargo fmt --all --check

# Rust: clippy with every warning treated as an error.
rust-lint:
    cargo clippy --workspace --all-targets --locked -- -D warnings

# Rust: tests.
rust-test:
    cargo test --workspace --locked

# TypeScript: formatting.
ts-fmt-check: install
    pnpm format:check

# TypeScript: lint.
ts-lint: install
    pnpm lint

# TypeScript: strict type check.
ts-typecheck: install
    pnpm typecheck

# TypeScript: tests.
ts-test: install
    pnpm test
