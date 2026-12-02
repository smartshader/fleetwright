# 0011: Agents run on Orca bots, and a reviewer bot gates merges

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #46

Supersedes two points of [0008](0008-automatic-dispatch.md): the dispatcher
workflow in `.github/workflows/`, and the rejection of merging without the
owner's approval.

## Context

Agent runs moved off GitHub Actions jobs on 2 December 2026. They now run as
workers started by two Orca bots on the owner's machine, and the two bootstrap
workflows are disabled. With a second model reviewing every pull request, the
owner approving each merge by hand became the slowest step, so the owner
decided to hand routine merges to the bots. 0008 rejected exactly that, so the
change needs its own record.

## Decision

**Two bots stand in for the product until it works on its own repository
(#16).** `foreman` acts with the owner's GitHub identity. `marshal` posts a
review as the `orca-bots` GitHub app when a pull request event wakes it; what
it does with `gh`, such as setting a label, goes out as the owner.

| Bot | Job |
|---|---|
| `foreman` | Starts a worker on each ready issue, opens the pull request, answers review findings and failed checks, and merges |
| `marshal` | Reviews every pull request on a different model from the one that wrote it, and says when it is ready to merge |

The rules for which issue is ready do not change: 0008 still holds for
eligibility, dependencies, the limit of one issue in progress, and a failed
run stopping the line.

**`foreman` merges a pull request when all of these are true:**

- `marshal` reviewed the current head commit and reported it ready to merge.
- Every check is green on that commit, and there are no conflicts.
- No finding or review request is open.
- The issue does not carry `needs: decision` for a question the owner has not
  answered.

**The owner still merges:**

- A pull request that touches a protected path.
- A pull request whose issue is labelled `review: careful`.
- A pull request opened by anyone other than the owner or the owner's agents.
- Any pull request whose description says the owner merges it.

`marshal` never merges. `foreman` never reviews or approves. Neither pushes to
`main`, and neither bypasses branch protection.

**Branch protection on `main`** requires a pull request and a passing `check`
status, for administrators too, and blocks force pushes. It requires no
approving review: `foreman` opens pull requests as the owner, and GitHub does
not let an author approve their own pull request.

**The owner is accountable for every merge,** including the ones a bot makes.
The owner chose this process, can stop it by pausing either bot, and reverts a
merge that should not have happened.

**The disabled workflows** `bootstrap-agent.yml` and `dispatch-ready.yml` are
removed by the owner, since agents cannot push to `.github/`.

## Consequences

- The per-merge human approval is gone for routine pull requests. What replaces
  it is the review by a second model, the required `check` status, the
  stop-the-line labels, and the list of pull requests the owner still merges.
- Every rule that defines the system sits on a protected path, so no bot can
  merge a change to the rules, the checks' configuration or the agent
  instructions.
- The second-model review is not enforced by GitHub. It rests on the bots'
  instructions, so it is listed as *Review* in
  [08-enforcement.md](../08-enforcement.md).
- Work only moves while the owner's machine is on, and workers run with the
  owner's local access, not in a throwaway job with a scoped token. This is the
  stand-in only: the product's sandbox is still a CI job
  ([0004](0004-ci-jobs-as-sandbox.md)).
- A wrong merge is found after the fact, not before. Deploy on merge, when it
  exists (#15), must be able to roll back for this reason too.

## Alternatives considered

- **Keep the owner's approval on every merge:** safest, but the owner is the
  bottleneck again, which 0008 set out to remove.
- **Merge when checks pass, with no review:** the checks are still young, and
  several rules are review-only.
- **Let `marshal` both review and merge:** one bot would then judge and act on
  its own judgement. Two bots keep the reviewer from merging its own verdict.
- **Let the bots merge protected paths too:** they could then change the rules
  that constrain them.
