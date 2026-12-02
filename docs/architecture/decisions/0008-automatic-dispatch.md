# 0008: Work starts automatically from the dependency graph

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #34

Supersedes one point of [0007](0007-mvp-scope.md): the owner no longer starts
every run by hand.

## Context

Starting each issue by hand made the owner the scheduler. The issues already
say what they depend on, so the order of work can be derived. The owner wants
one routine job: approving merges.

## Decision

- Each task records the issues it depends on. A task is `Blocked` until all of
  them are closed, then `Queued`.
- Issues become tasks without a manual trigger. An issue is eligible when it is
  in the active milestone, carries a model label and was written by a
  maintainer.
- A third limit, `max_active_tasks`, starts at 1, so work proceeds one task at
  a time until parallel work is shown to be safe.
- A failed run stops the line and waits for a person.
- Until the product can do this itself, a small dispatcher workflow in
  `.github/workflows/` does the same job.

## Consequences

- The owner reviews and merges. Nothing else is routine.
- Merge approval is now the main safety gate, together with eligibility (only
  maintainers decide what is in the milestone) and the one-at-a-time limit.
- Dependencies must be kept accurate on every issue. A missing one lets a task
  start too early.
- One task at a time is slow. Raising the limit needs evidence that parallel
  tasks do not collide on shared files such as lock files and the allowlist.

## Alternatives considered

- **Keep the manual label:** safest, but the owner becomes the bottleneck.
- **Start every ready task in parallel:** fastest, but independent tasks still
  touch shared files and would conflict.
- **Auto-merge when checks pass:** removes the last human gate. Not while the
  checks are young.
