# Fleetwright: one entry point. `just check` runs every rule that can run
# locally; CI runs the same command. See docs/architecture/08-enforcement.md.

set shell := ["bash", "-euo", "pipefail", "-c"]

# Run every local check: audit, duplication, format, lint, type check and tests.
default: check

# Audit and duplication, then format, lint, type check and test.
check: audit duplication ts-fmt-check ts-lint ts-typecheck ts-test

# Rewrite files to the expected formatting.
fmt: install
    pnpm format

# Install TypeScript dependencies exactly as locked.
install:
    pnpm install --frozen-lockfile

# npm advisories.
audit: install
    pnpm audit

# Duplicated blocks (.jscpd.json): no clone that main does not already have.
duplication: install
    pnpm duplication --baseline-from-ref "$(git merge-base origin/main HEAD 2>/dev/null || git merge-base main HEAD)" --fail-on-new-clones=0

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
