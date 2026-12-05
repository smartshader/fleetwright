# AGENTS.md: `core/app`

Local conventions for this component. The root [AGENTS.md](../../AGENTS.md) and
the [architecture blueprint](../../docs/architecture/README.md) apply first.

- Use cases, port interfaces, port data types, `PortError` and `AppError`.
- Depends on `domain` only. No IO.
- Ships one conformance suite per extension point.
- See [03-ports.md](../../docs/architecture/03-ports.md).

## Local conventions

- Conformance suites and in-memory fakes live in `src/conformance/`, exported
  from `@fleetwright/app/conformance`.
- A suite takes a factory and makes a new, empty implementation for each test.
