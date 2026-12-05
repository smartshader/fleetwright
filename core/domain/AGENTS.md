# AGENTS.md: `core/domain`

Local conventions for this component. The root [AGENTS.md](../../AGENTS.md) and
the [architecture blueprint](../../docs/architecture/README.md) apply first.

- Tasks, runs, state machines, trace event types and `DomainError`.
- Depends on nothing in the workspace. No IO: time and identifiers enter as
  arguments.
- See [02-domain.md](../../docs/architecture/02-domain.md).

## Local conventions

- Validate with `parse`, giving every schema check its own fixed reason.
- Values are branded Zod types made by a `to...()` function. State is a class
  with `restore()` and `toStored()`; a transition returns a new object.
