# Contributing

Contributions from people and from coding agents are both welcome. This
project is largely built by agents, so the rules are written to work for both.

## The same checks for everyone

Human and AI contributions pass exactly the same checks. There is no separate
path and no relaxed rules for either. `just check` runs everything that can run
locally; CI runs the same command. The repository owner merges every pull
request from a contributor.

## Before you start

1. Read the [architecture blueprint](docs/architecture/README.md), starting
   with the layers and the enforcement rules.
2. Work on one issue only. **One task, one pull request, one component.**
3. If the task needs a new crate, port, table, dependency or rule that the
   blueprint does not describe, stop and say so on the issue. That starts as a
   decision record, not as code. See
   [09-process.md](docs/architecture/09-process.md).
4. Do not edit protected paths (listed in
   [08-enforcement.md](docs/architecture/08-enforcement.md)) unless the issue
   asks for exactly that. They need the repository owner's approval.
5. Run `just check` before opening the pull request.

## Disclose AI involvement

If an AI agent wrote or helped write any part of a pull request:

- Say so in the pull request description, and name the agent and the model.
- Name the agent and model in a trailer on each commit it contributed to, for
  example `Co-Authored-By: <agent and model>`.

The commit check verifies the trailer. Disclosure is not a reason for a
pull request to be treated differently; it is there so reviewers know what they
are looking at.

## Sign off every commit

Every commit carries a `Signed-off-by` line (`git commit -s`). By signing off,
the person opening the pull request certifies that they have the right to
submit the work under this project's licence, and takes responsibility for it.
This applies to agent-written commits too: the person who opens the pull
request signs off.

## Commits and pull requests

- Use conventional commit messages.
- The pull request description says which issue it closes.
- Keep the diff small and within one component. Docs and tests may sit
  alongside the code they cover.

## Pointing your own agent at this repository

Make your agent load these files before it does anything:

1. `AGENTS.md` in the repository root, and any `AGENTS.md` in the directory it
   works in.
2. [`docs/architecture/README.md`](docs/architecture/README.md), then the files
   it lists that apply to the component being changed.
3. This file.

Then give it a single issue. The agent should run `just check` before it opens
the pull request, and should stop and report instead of inventing structure
the blueprint does not describe.
