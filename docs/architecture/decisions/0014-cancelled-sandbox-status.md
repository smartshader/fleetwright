# 0014: A cancelled sandbox status

- **Status:** Accepted
- **Date:** 2026-12-05
- **Issue:** #42

## Context

`SandboxPort` can cancel a run, but none of its statuses said that a run was
cancelled. Writing the port's conformance suite needs to fix what `status`
reports afterwards.

## Decision

- The sandbox status gains `Cancelled`.
- A pending or running run that is cancelled ends as `Cancelled`, possibly only
  after `cancel` returns.
- Cancelling a finished run succeeds and leaves its status as it is.

## Consequences

- A run stopped on purpose can be told apart from one that failed.
- Every sandbox plugin has to tell the two apart.
- The domain's run states do not change. The use case that first cancels a run
  settles how that run is recorded.

## Alternatives considered

- **End a cancelled run as `Failed`:** no new status, but a deliberate stop
  looks like a fault and could be retried as one.
