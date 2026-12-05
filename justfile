# Fleetwright: one entry point. `just check` runs every rule that can run
# locally; CI runs the same command. See docs/architecture/08-enforcement.md.

set shell := ["bash", "-euo", "pipefail", "-c"]

# Run every local check: audit, duplication, format, lint, type check and tests.
default: check

# Repository checks, suppressions, audit and duplication, then format, lint,
# layers, type check and test.
check: repo-checks suppressions test-guard audit duplication ts-fmt-check ts-lint ts-layers ts-typecheck ts-test

# Rewrite files to the expected formatting.
fmt: install
    pnpm format

# Install TypeScript dependencies exactly as locked.
install:
    pnpm install --frozen-lockfile

# Repository checks in scripts/check/: the dependency allowlist, commit messages,
# decision records, and the size cap and one component.
repo-checks:
    node scripts/check/main.ts deps
    node scripts/check/main.ts commits
    node scripts/check/main.ts records
    node scripts/check/main.ts diff

# No new lint suppression or duplication-ignore marker outside the approved list.
suppressions: install
    node scripts/check/main.ts suppressions

# No test removed, skipped or focused.
test-guard: install
    node scripts/check/main.ts tests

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

# TypeScript: layer direction, entry points, declared imports and no IO in core/.
ts-layers: install
    pnpm layers

# TypeScript: strict type check.
ts-typecheck: install
    pnpm typecheck

# TypeScript: tests.
ts-test: install
    pnpm test

# Start the throwaway database for plugin conformance tests, or reuse it.
db port="5433" name="fleetwright-test-pg":
    if docker container inspect {{name}} >/dev/null 2>&1; then docker start {{name}} >/dev/null; else \
        docker run --detach --name {{name}} --publish 127.0.0.1:{{port}}:5432 \
            --env POSTGRES_USER=fleetwright --env POSTGRES_PASSWORD=fleetwright \
            --env POSTGRES_DB=fleetwright_test postgres:18 >/dev/null; fi
    for attempt in {1..60}; do \
        docker exec {{name}} pg_isready --quiet --host 127.0.0.1 --username fleetwright && break; \
        if ((attempt == 60)); then docker logs {{name}}; exit 1; fi; sleep 1; done
    address=$(docker port {{name}} 5432/tcp | head -n 1); \
        echo "export TEST_DATABASE_URL=postgres://fleetwright:fleetwright@localhost:${address##*:}/fleetwright_test"
