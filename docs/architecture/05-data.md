# Data ownership

Only `plugins/store-postgres` contains SQL. Everything else reaches data through
`StorePort`.

## Tables

| Table | Holds | Written by (use case) | Read by |
|---|---|---|---|
| `tasks` | One row per task, with its state and the issues it depends on | Intake from forge events, scheduler, review loop | Scheduler, API |
| `runs` | One row per attempt | Scheduler, run ingest | Scheduler, API |
| `run_events` | Append-only trace events | Run ingest | API, later analytics |
| `forge_deliveries` | Webhook delivery identifiers already handled | Intake from forge events | Intake from forge events |
| `users`, `sessions` | UI logins | Auth use cases | Auth use cases |

## Rules

1. **`run_events` is append-only.** Rows are never updated or deleted by
   application code.
2. **State changes go through the domain.** A use case loads a task, calls a
   transition function, and saves the result. No query sets a state directly.
3. **Claiming is atomic.** `claim_next` uses row locking so two schedulers never
   get the same task. This is why no separate queue is needed.
4. **Plain Postgres only.** No feature specific to one hosting provider, so the
   product can be self-hosted and the provider can change.
5. **Migrations are backward compatible.** Add in one release, remove in a later
   one, so a rollback never meets a schema it cannot read.
6. **Migrations are a protected path** and need the owner's approval.
7. **A new table or column needs a decision record** if it changes who owns
   what. Adding a column to a table the use case already owns does not.
