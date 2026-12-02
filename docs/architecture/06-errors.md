# Error model

Each layer has its own error type. Errors are values with a kind, never bare
strings.

| Layer | Type | Kinds |
|---|---|---|
| Domain | `DomainError` | Invalid transition, limit reached, invalid value |
| App (ports) | `PortError` | `NotFound`, `Conflict`, `Rejected`, `Unavailable`, `Invalid` |
| App (use cases) | `AppError` | Wraps a `DomainError` or a `PortError`, plus use-case specific kinds |
| Server | HTTP problem response | Mapped from `AppError` in one place |

## Crossing boundaries

- A plugin maps its library's errors to `PortError` at its edge. No database,
  HTTP or forge error type appears in a port signature.
- `PortError::Unavailable` means "try again later". The scheduler may retry it.
  Every other kind is final for that operation.
- A use case never matches on a plugin-specific detail. If it needs to tell two
  cases apart, the port gets a new kind, through a decision record.
- The server maps `AppError` to a status code and a problem body in a single
  function. Handlers do not build error responses by hand.

## Rules

- No string errors and no catch-all error types in `domain`, `app` or plugins.
- No error is swallowed. It is handled, returned, or logged with its kind and
  then returned.
- No `unwrap` or `expect` outside tests and the server's startup code.
- Secrets never appear in error messages or logs.
