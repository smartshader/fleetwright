# Domain model

Everything here lives in `core/domain`. It is pure: no IO and nothing async.

## Task

A unit of work created from one forge issue.

| Field | Meaning |
|---|---|
| `id` | Task identifier |
| `repo` | The repository the issue belongs to |
| `issue` | The issue number on the forge |
| `depends_on` | The issues that must be finished before this task may start |
| `work_type` | `Design` or `Implementation` |
| `model` | The model the agent must use, taken from the issue |
| `state` | See below |
| `review_rounds` | How many times review feedback has re-queued the task |

### Task states

```
Blocked -> Queued -> Claimed -> Running -> AwaitingReview -> Done
              ^                    |              |
              |                    v              v
              +---- Requeued <-----+--------------+
                                   |
                                   v
                                 Failed
```

A task is created `Blocked` if any issue it depends on is still open, and
`Queued` otherwise.

| From | To | When |
|---|---|---|
| `Blocked` | `Queued` | The last issue it depends on is closed |
| `Queued` | `Claimed` | The scheduler claims it |
| `Claimed` | `Running` | The sandbox reports the run started |
| `Claimed` | `Requeued` | The run could not be started, and retries remain |
| `Claimed` | `Failed` | The run could not be started, and no retries remain |
| `Running` | `AwaitingReview` | The run succeeded and a pull request is open |
| `Running` | `Requeued` | The run failed or timed out, and retries remain |
| `Running` | `Failed` | The run failed or timed out, and no retries remain |
| `AwaitingReview` | `Requeued` | A check failed or a reviewer commented, and rounds remain |
| `AwaitingReview` | `Failed` | The review round cap is reached |
| `AwaitingReview` | `Done` | The pull request is merged or closed |
| `Requeued` | `Claimed` | The scheduler claims it again |

Any other transition is an error. Transitions are methods that return the new
value or throw a `DomainError`; callers cannot set a state directly.

## Run

One attempt at a task.

| Field | Meaning |
|---|---|
| `id` | Run identifier |
| `task_id` | The task this run belongs to |
| `attempt` | 1 for the first run of a task, then counting up |
| `feedback` | Review comments or check failures that caused this run, if any |
| `state` | `Starting`, `Running`, `Succeeded`, `Failed`, `TimedOut` |

A run moves forward only: `Starting -> Running -> Succeeded | Failed | TimedOut`.
`Starting` may also go straight to `Failed`.

## Limits in the MVP

Three numbers, all configuration:

- `max_attempts`: runs allowed per task before it fails.
- `max_review_rounds`: times review feedback may re-queue a task.
- `max_active_tasks`: tasks that may be claimed, running or awaiting review at
  once. Starts at 1. The scheduler claims nothing while at the limit.

The sandbox's own job timeout stops a stuck run. There are no token or spend
limits in the MVP.

## Rules

- Every transition has a test.
- State is changed only through the transition methods.
- Stored and received data is validated before it becomes a domain value.
- Identifiers and timestamps are passed in. The domain never generates them.
