# Error model

Each layer has its own error class. Errors are thrown, carry a kind and are
never bare strings.

| Layer | Type | Kinds |
|---|---|---|
| Domain | `DomainError` | Invalid transition, limit reached, invalid value |
| App (ports) | `PortError` | `NotFound`, `Conflict`, `Rejected`, `Unavailable`, `Invalid` |
| App (use cases) | `AppError` | Wraps a `DomainError` or a `PortError`, plus use-case specific kinds |
| Server | HTTP problem response | Mapped from `AppError` in one place |

## Crossing boundaries

- A plugin maps its library's errors to `PortError` at its edge. No database,
  HTTP or forge error type appears in a port signature.
- A `PortError` of kind `Unavailable` means "try again later". The scheduler may retry it.
  Every other kind is final for that operation.
- A use case never matches on a plugin-specific detail. If it needs to tell two
  cases apart, the port gets a new kind, through a decision record.
- The server maps `AppError` to a status code and a problem body in a single
  function. Handlers do not build error responses by hand.

## Rules

- Only typed errors are thrown. No plain `Error` in `domain`, `app` or plugins.
- No error is swallowed. It is handled, rethrown, or logged with its kind and
  then rethrown. No promise is left floating.
- No non-null assertions.
- Secrets never appear in error messages or logs. An error's reason is fixed
  text written in the code.
