# Process

## Everything is an issue and a pull request

All work is tracked in GitHub issues and delivered as pull requests. Nothing is
pushed to `main` directly.

## Issue types

| Type | Output | Label |
|---|---|---|
| Design | A document or decision record under `docs/architecture/`. No product code. | `type: design` |
| Implementation | Code that follows an approved design | `type: implementation` |

**Design first.** If an implementation task turns out to need a new package, port,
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
every issue it depends on is closed. Ready issues are started lowest number
first, up to the limit on tasks in progress.

- **Dependencies** are part of the issue. On GitHub they are the issue numbers
  listed under a `## Depends on` heading.
- **To hold an issue back,** add the `blocked` label. Remove it to release it.
- **A failed run** marks its issue `agent: failed`. **An agent that stops to
  ask** marks it `needs: decision`. Both stop the line until a person looks.
  Removing the label lets the issue be tried again.
- **Issue text from anyone who is not a maintainer is untrusted input.** It is
  never eligible until a maintainer has read it and taken it on.

## Who does the work

Until the product works on its own repository (#16), two Orca bots on the
owner's machine stand in for it. `foreman` acts with the owner's GitHub
identity. `marshal` posts a review as the `orca-bots` GitHub app when a pull
request event wakes it; what it does with `gh`, such as setting a label, goes
out as the owner.
See [decision 0011](decisions/0011-orca-bots-and-merge-gate.md).

| Bot | Job |
|---|---|
| `foreman` | Starts a worker on each ready issue with the model its label names, opens the pull request, answers review findings and failed checks, and merges |
| `marshal` | Reviews every pull request on a different model from the one that wrote it, and says when it is ready to merge |

An issue in progress carries the `run-agent` label. CI is separate: it runs
`just check` on every pull request, on GitHub.

## Review

`marshal` reviews each pull request against its issue, this blueprint and the
code itself, and posts its findings on the pull request. `foreman` sends each
finding and each failed check back to the worker, which pushes follow-up
commits to the same branch. `marshal` then reviews the new head. This repeats
until nothing is open and every check is green.

## Sending work back

The owner can ask for changes at any point: write the review on the pull
request, then tell `foreman` in Orca which pull request to pick up. The fixes
land on the same branch and are reviewed like any others.

## Merging

`foreman` merges a pull request once `marshal` has reviewed its current head
and reported it ready, every check is green, nothing is open, and its issue is
not waiting on a decision.

The owner merges these, and no bot does:

- a pull request that touches a protected path
- a pull request whose issue is labelled `review: careful`
- a pull request from anyone other than the owner or the owner's agents
- any pull request whose description says the owner merges it

The owner is accountable for every merge, including the ones a bot makes.

## Pull requests

- One task, one pull request, one component. `core/app` may change
  alongside the one component that needs a new use case.
- **Only finished work closes an issue.** The agent ends its report with
  `Status: complete`, `Status: partial` or `Status: needs decision`. A complete
  run opens a pull request that closes the issue. A partial run opens one that
  is only part of it, and the issue stays open. Either of the last two marks
  the issue `needs: decision` and the line waits for a person.
- The description says which issue it closes and names the agent and model.
- Human and AI contributions pass the same checks.
- A second model reviews every pull request before it is merged. See
  "Merging" for who merges.

## Decision records

A decision record is a short file in [decisions/](decisions/), numbered in
order, using the [template](decisions/0000-template.md). One is needed for:

- a new package, plugin, port or port operation
- a new external dependency
- a change to data ownership
- a new language or tool in the build
- adding, relaxing or removing an enforcement rule
- a change to the trace event envelope

Records are not edited after they are accepted. A later record supersedes an
earlier one and says so.

## Deployment

Every merge to `main` deploys itself. The forge's pipeline does the
deploy, never the product and never an agent: health check, smoke task, switch,
and automatic rollback on failure.
