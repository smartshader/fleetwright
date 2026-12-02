# fleetwright

Fleetwright turns issues into pull requests using the coding agent a team
already pays for. The MVP does exactly that: issue in, pull request out.

## An AI-driven project

Most of the code in this repository is written by coding agents, and the
product is used to build itself.

- **A human approves every merge.** A person reviews each pull request, approves
  it, and is accountable for it. Agents cannot merge on their own.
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
