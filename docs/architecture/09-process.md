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

Only the repository owner starts an agent on an issue, by adding the
`run-agent` label. Issue text written by anyone else is untrusted input and is
read by the owner before it is labelled.

## Pull requests

- One task, one pull request, one component.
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
