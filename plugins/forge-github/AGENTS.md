# AGENTS.md: `plugins/forge-github`

Local conventions for this component. The root [AGENTS.md](../../AGENTS.md) and
the [architecture blueprint](../../docs/architecture/README.md) apply first.

- Implements `ForgePort` and nothing else.
- Depends on `app` and `domain` only, plus its own approved libraries.
- Exposes one public function, `register(registry, config)`.
- Maps its library errors to `PortError` at its edge.
- Passes the conformance suite for its extension point.
- See [04-plugins.md](../../docs/architecture/04-plugins.md).

## Local conventions

None yet. Add them here as the component grows.
