# fleetwright

Fleetwright turns issues into pull requests using the coding agent a team
already pays for. The MVP does exactly that: issue in, pull request out.

It is a small proof of concept written in TypeScript only. The move from Rust is
under way: see
[decision 0012](docs/architecture/decisions/0012-typescript-only.md).

## An AI-driven project

Most of the code in this repository is written by coding agents, and the
product is used to build itself.

- **Every change is reviewed, and a person is accountable for it.** A second
  model reviews each pull request before it is merged. Routine pull requests
  are then merged by an agent; the owner merges anything that changes the
  rules, the checks or the agent instructions, anything whose issue is
  labelled `review: careful`, and every pull request from an outside
  contributor. See
  [09-process.md](docs/architecture/09-process.md).
- **AI contributions are welcome.** AI-assisted and fully AI-authored pull
  requests are accepted on the same terms as any other. See
  [CONTRIBUTING.md](CONTRIBUTING.md) for how to disclose them.

## Where the rules live

Rules are written down once and enforced by checks, not by memory.

- **Architecture blueprint:** [docs/architecture/](docs/architecture/README.md)
  fixes the layers, ports, data and process. Read it before changing anything.
- **`AGENTS.md`:** the instructions every coding agent must follow in this
  repository.
- **`just check`:** runs every rule that can run locally. CI runs the same
  command, so a local pass means a CI pass. The rules and their checks are
  listed in [08-enforcement.md](docs/architecture/08-enforcement.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

See [LICENSE](LICENSE).
