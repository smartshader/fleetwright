# AGENTS.md: `web/`

Local conventions for this component. The root [AGENTS.md](../AGENTS.md) and
the [architecture blueprint](../docs/architecture/README.md) apply first.

- SvelteKit application: pages and UI state.
- Depends on `packages/*` only, through their entry points.
- Talks to the API only through `@fleetwright/api-client`.
- Server routes hold no business logic and never call a model provider.

## Local conventions

None yet. Add them here as the component grows.
