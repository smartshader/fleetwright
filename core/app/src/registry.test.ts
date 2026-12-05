import { PluginRegistry, type Register } from "@fleetwright/app";
import {
  InMemoryAgent,
  InMemoryForge,
  InMemorySandbox,
  InMemoryStore,
} from "@fleetwright/app/conformance";
import { toRepository } from "@fleetwright/domain";
import { describe, expect, it } from "vitest";

const selection = {
  forge: "memory",
  agent: "memory",
  sandbox: "memory",
  store: "memory",
};

function filled() {
  const ports = {
    forge: new InMemoryForge(toRepository({ owner: "owner", name: "repo" })),
    agent: new InMemoryAgent(),
    sandbox: new InMemorySandbox(),
    store: new InMemoryStore(),
  };
  const registry = new PluginRegistry();
  registry.forge("memory", ports.forge);
  registry.agent("memory", ports.agent);
  registry.sandbox("memory", ports.sandbox);
  registry.store("memory", ports.store);
  return { registry, ports };
}

const failure = (kind: string) =>
  expect.objectContaining({ name: "PortError", kind }) as Error;

describe("the plugin registry", () => {
  it("selects the named port of each extension point", () => {
    const { registry, ports } = filled();
    const other = new InMemoryAgent();
    const register: Register = (target) => {
      target.agent("other", other);
    };
    register(registry, {});

    const first = registry.select(selection);
    expect(first.forge).toBe(ports.forge);
    expect(first.agent).toBe(ports.agent);
    expect(first.sandbox).toBe(ports.sandbox);
    expect(first.store).toBe(ports.store);
    expect(registry.select({ ...selection, agent: "other" }).agent).toBe(other);
  });

  it.each(["forge", "agent", "sandbox", "store"] as const)(
    "refuses a second %s plugin of one name, keeping the first",
    (point) => {
      const { registry, ports } = filled();
      const again = filled().ports;
      const add = {
        forge: () => {
          registry.forge("memory", again.forge);
        },
        agent: () => {
          registry.agent("memory", again.agent);
        },
        sandbox: () => {
          registry.sandbox("memory", again.sandbox);
        },
        store: () => {
          registry.store("memory", again.store);
        },
      };
      expect(add[point]).toThrow(failure("Conflict"));
      expect(registry.select(selection)[point]).toBe(ports[point]);
    },
  );

  it.each(["forge", "agent", "sandbox", "store"] as const)(
    "refuses an unregistered %s plugin",
    (point) => {
      const { registry } = filled();
      // Registered, but only on another extension point.
      registry.agent("elsewhere", new InMemoryAgent());
      const name = point === "agent" ? "missing" : "elsewhere";
      expect(() => registry.select({ ...selection, [point]: name })).toThrow(
        failure("NotFound"),
      );
    },
  );

  it.each([
    ["nothing", undefined],
    ["a list", []],
    ["a missing key", { forge: "memory", agent: "memory", sandbox: "memory" }],
    ["an empty name", { ...selection, store: "" }],
    ["a name that is no string", { ...selection, store: 1 }],
    ["an unknown key", { ...selection, notifier: "memory" }],
  ])("refuses a selection with %s", (_, input) => {
    const { registry } = filled();
    expect(() => registry.select(input)).toThrow(failure("Invalid"));
  });
});
