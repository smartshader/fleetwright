# AGENTS.md: `server/`

Local conventions for this component. The root [AGENTS.md](../AGENTS.md) and
the [architecture blueprint](../docs/architecture/README.md) apply first.

- The only composition root: wiring, HTTP handlers, scheduler loop, config.
- Holds the one list of plugin `register` calls. Nothing else constructs a
  plugin.
- May depend on `app`, `domain` and every plugin, plus its own approved
  libraries.
- Handlers parse input, call one use case and map the result. No business
  rules, no SQL.
- `AppError` is mapped to an HTTP problem response in one function.
- Configuration is JSON, validated at startup.
- No build step: Node runs the TypeScript directly, so relative imports name the
  `.ts` file.

## Local conventions

None yet. Add them here as the component grows.
