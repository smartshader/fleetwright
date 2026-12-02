# AGENTS.md: `crates/server`

Local conventions for this component. The root [AGENTS.md](../../AGENTS.md) and
the [architecture blueprint](../../docs/architecture/README.md) apply first.

- The only composition root: wiring, HTTP handlers, scheduler loop, config.
- Holds the one list of plugin `register` calls.
- Handlers parse input, call one use case and map the result. No business
  rules, no SQL.
- `unwrap` and `expect` are allowed only in startup code.

## Local conventions

None yet. Add them here as the component grows.
