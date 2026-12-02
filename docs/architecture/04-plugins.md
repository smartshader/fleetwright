# Plugin model

A plugin is one crate under `plugins/` that implements one port.

## Extension points

| Extension point | Port | MVP plugin |
|---|---|---|
| Forge | `ForgePort` | `forge-github` |
| Agent | `AgentPort` | `agent-claude` |
| Sandbox | `SandboxPort` | `sandbox-ci` |
| Store | `StorePort` | `store-postgres` |

## The contract

Every plugin crate:

1. Is named `<extension-point>-<name>` and lives in `plugins/<that name>/`.
2. Depends on `app` and `domain` only, plus its own external libraries.
3. Implements exactly one port.
4. Exposes one public function, `register(registry, config)`, and nothing else
   the server needs to know about.
5. Reads its settings from its own section of the configuration, which it
   validates in `register`. A plugin with invalid settings fails at startup,
   not at first use.
6. Passes the conformance suite for its extension point.

## Registration

`crates/server` is the composition root. It holds one list of `register` calls.
Configuration says which plugin is active for each extension point:

```toml
[plugins]
forge = "github"
agent = "claude"
sandbox = "ci"
store = "postgres"
```

Adding a plugin is: a new crate, one line in the server's list, one entry in
[dependencies.toml](dependencies.toml). Removing one is the reverse.

## Conformance suites

`crates/app` ships a test suite per extension point, written against the port
trait, together with an in-memory fake of each port. Both sit behind the
`conformance` feature so normal builds do not include them. Each plugin runs the suite against its own implementation. The suite is
the definition of correct behaviour: for example, that `claim_next` never hands
the same task to two callers, or that `verify_delivery` rejects a bad signature.

A plugin that needs a real external service to pass (a database, a forge) runs
the suite against a throwaway instance, never against production. The store
plugin uses the database in `TEST_DATABASE_URL`, which CI and the agent runner
provide.

## Compiled in, for now

MVP plugins are ordinary crates linked into the server binary. There is no
dynamic loading. Out-of-process plugins for third parties are a later design
issue; ports already pass plain data so that step does not change the core.
