# 0007: The MVP only orchestrates agents

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #1

## Context

There are many directions the product could take: gateways, budgets, policy,
evaluation, analytics. Building them before the core loop works would be
guessing.

## Decision

The MVP does one thing: a labelled issue becomes a pull request, and review
feedback sends the agent back to work. The agent talks straight to its model
provider with the team's own key. The scheduler has a retry limit and a review
round cap, and nothing else. Trace events are stored from the first run so
later features have data.

The MVP is finished when the product can work on its own repository.

## Consequences

- No spend or concurrency protection beyond the sandbox's timeout and the two
  caps. The owner starts every run by hand, which bounds the risk.
- Gateway, evaluator, notifier and intake are named ports with no code.
- Later features are built by the product itself.

## Alternatives considered

- **Start with measurement and add orchestration later:** useful sooner as a
  read-only tool, but the product could not build itself.
- **Build limits and a gateway first:** safer on paper, slower to learn
  anything.
