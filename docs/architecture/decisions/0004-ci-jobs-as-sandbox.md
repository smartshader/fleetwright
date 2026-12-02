# 0004: CI jobs are the first sandbox

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #1

## Context

Each task needs an isolated place to run an agent. Running our own containers
or a cluster costs money and operations time the project does not have yet.

## Decision

The MVP sandbox plugin runs each task as a job on the forge's own CI runners.
The job uses the forge's short-lived token and its own timeout. Other sandboxes
are trialled straight after the MVP as further plugins.

## Consequences

- No sandbox infrastructure to operate. On a public repository the runs are
  free; for teams using the product, runs use their own CI minutes.
- Session length, start time and network control are whatever the CI runner
  gives. Long, stateful sessions fit poorly.
- The product depends on the forge's CI being available.

## Alternatives considered

- **A container per task on our own host:** full control, but ongoing cost and
  operations.
- **Hosted agent sandboxes:** good fit later; trialled after the MVP.
- **Kubernetes or OpenShift:** an enterprise option, far too heavy for now.
