# Ports

A port is an interface in `core/app` that the core uses to reach the outside
world. Plugins implement ports. Ports take and return plain data: no handles,
no connections, no library types from a plugin's dependencies.

## MVP ports

`ForgePort`, `SandboxPort` and `StorePort` return promises. `AgentPort` is
synchronous because it is pure. See
[decision 0013](decisions/0013-typescript-tooling.md).

### ForgePort

Talks to the code host.

| Operation | Purpose |
|---|---|
| `verifyDelivery(headers, body)` | Check a webhook signature and turn the payload into a `ForgeEvent`. Rejects anything unsigned or wrongly signed. |
| `fetchIssue(issueRef)` | Read an issue's title, body, whether it is open or closed, labels, milestone, author role and the issues it depends on. |
| `eligibleIssues(repo)` | List open issues in the active milestone that carry a model label and were written by a maintainer. |
| `openPullRequest(newPullRequest)` | Open a pull request from a task branch, linked to its issue. |
| `postStatus(issueRef, status)` | Comment on the issue: started, pull request opened, failed with reason. |

`ForgeEvent` is one of: issue opened or changed, issue closed, check failed on
a pull request, review comment on a pull request, pull request merged or
closed. Anything else is ignored.

How a forge records dependencies is the plugin's business. The GitHub plugin
reads the issue numbers under a `## Depends on` heading. The core only sees a
list of issue references.

### SandboxPort

Runs a task somewhere isolated.

| Operation | Purpose |
|---|---|
| `start(runSpec)` | Start a run and return a `SandboxHandle` (plain data, for example a job identifier). |
| `status(handle)` | Report `Pending`, `Running`, `Succeeded`, `Failed`, `TimedOut` or `Cancelled`. |
| `cancel(handle)` | Stop a pending or running run, which then ends as `Cancelled`, possibly not at once. A finished run is left as it is. See [decision 0014](decisions/0014-cancelled-sandbox-status.md). |

`RunSpec` carries the repository, issue, branch name, model, any review
feedback, the agent invocation (below) and a short-lived run token.

### AgentPort

Describes how to run one kind of coding agent. It does not start processes;
the sandbox does that.

| Operation | Purpose |
|---|---|
| `invocation(task, feedback)` | Build the `AgentInvocation`: command, arguments, model, prompt and the names of the secrets it needs. |
| `parseEvent(raw)` | Turn one line of the agent's raw output into zero or more trace events. |

Keeping this pure means any agent can run in any sandbox.

### StorePort

Persistence. One plugin implements all of it.

| Operation | Purpose |
|---|---|
| `recordDelivery(deliveryId)` | Remember a webhook delivery. Returns whether it was already seen. |
| `enqueue(task)` | Save a new task as `Queued`. |
| `claimNext()` | Atomically claim the oldest `Queued` or `Requeued` task. |
| `saveTask(task)`, `saveRun(run)` | Persist a state change. |
| `appendEvents(runId, events)` | Append trace events in order. |
| `task(id)`, `run(id)`, `tasks(filter)`, `events(runId, afterSeq)` | Reads for the API. |

## How run events reach the server

The agent runs inside the sandbox, not on the server. The sandbox job posts
raw agent output to the API as it happens, authenticated by the run token from
the `RunSpec`. The server passes each line through `AgentPort.parseEvent` and
stores the result with `StorePort.appendEvents`.

The run token is minted and verified by `server/`. The core treats it as
an opaque value: it is passed into the use case and on into the `RunSpec`.

## Future ports

Named so they have a place. No interface, no code, until a design issue says so.

| Port | Purpose |
|---|---|
| IntakePort | Accept tasks from chat-style front-ends |
| EvaluatorPort | Score finished runs |
| NotifierPort | Tell people about task outcomes |
| GatewayPort | Sit between agents and model providers |

## Rules

- A new port, or a new operation on an existing one, needs a decision record.
- Port data types live in `core/app` and are serialisable.
- Ports fail by throwing, or rejecting with, a `PortError`. See [06-errors.md](06-errors.md).
- Use cases depend on port interfaces, never on a plugin.
