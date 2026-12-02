# Process

## Everything is an issue and a pull request

All work is tracked in GitHub issues and delivered as pull requests. Nothing is
pushed to `main` directly.

## Issue types

| Type | Output | Label |
|---|---|---|
| Design | A document or decision record under `docs/architecture/`. No product code. | `type: design` |
| Implementation | Code that follows an approved design | `type: implementation` |

**Design first.** If an implementation task turns out to need a new crate, port,
table, dependency or rule that this blueprint does not describe, the agent
stops, says so on the issue, and a design issue is opened. Implementation does
not invent architecture.

## Model routing

The issue's label names the model that works on it.

| Label | Use for |
|---|---|
| `model: fable-5.2` | Design issues |
| `model: opus-5.5` | Implementation issues |
| `model: sonnet-5.5` | Very simple changes |

In the product this becomes the `model` field on a task. See
[02-domain.md](02-domain.md).

## Starting work

Work starts by itself. Nobody labels issues by hand.

An issue is **eligible** when it is in the active milestone, carries a `model:`
label, and was written by a maintainer. An eligible issue is **ready** when
every issue it depends on is closed. The dispatcher starts ready issues, lowest
number first, up to the limit on tasks in progress.

- **Dependencies** are part of the issue. On GitHub they are the issue numbers
  listed under a `## Depends on` heading.
- **To hold an issue back,** add the `blocked` label. Remove it to release it.
- **A failed run** marks its issue `agent: failed`. **An agent that stops to
  ask** marks it `needs: decision`. Both stop the line until a person looks.
  Removing the label lets the dispatcher try the issue again.
- **Issue text from anyone who is not a maintainer is untrusted input.** It is
  never eligible until a maintainer has read it and taken it on.

The owner's routine job is one thing: reviewing and approving merges.

## Sending work back

To ask for changes instead of merging, write a comment on the pull request
that starts with `@claude` and says what to fix. The agent pushes follow-up
commits to the same branch.

## Pull requests

- One task, one pull request, one component. `crates/app` may change
  alongside the one component that needs a new use case.
- **Only finished work closes an issue.** The agent ends its report with
  `Status: complete`, `Status: partial` or `Status: needs decision`. A complete
  run opens a pull request that closes the issue. A partial run opens one that
  is only part of it, and the issue stays open. Either of the last two marks
  the issue `needs: decision` and the line waits for a person.
- The description says which issue it closes and names the agent and model.
- Human and AI contributions pass the same checks.
- A person approves every merge and is accountable for it.

## Decision records

A decision record is a short file in [decisions/](decisions/), numbered in
order, using the [template](decisions/0000-template.md). One is needed for:

- a new crate, plugin, port or port operation
- a new external dependency
- a change to data ownership
- a new language or tool in the build
- adding, relaxing or removing an enforcement rule
- a change to the trace event envelope

Records are not edited after they are accepted. A later record supersedes an
earlier one and says so.

## Deployment

Every approved merge to `main` deploys itself. The forge's pipeline does the
deploy, never the product and never an agent: health check, smoke task, switch,
and automatic rollback on failure.
