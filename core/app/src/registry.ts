// The plugin registry. See docs/architecture/04-plugins.md.
import { z } from "zod";
import type { AgentPort } from "./agent.ts";
import { PortError } from "./error.ts";
import type { ForgePort } from "./forge.ts";
import type { SandboxPort } from "./sandbox.ts";
import type { StorePort } from "./store.ts";

/** The active plugins: one port for each extension point. */
export interface Plugins {
  /** The code host. */
  readonly forge: ForgePort;
  /** The coding agent. */
  readonly agent: AgentPort;
  /** Where runs happen. */
  readonly sandbox: SandboxPort;
  /** Persistence. */
  readonly store: StorePort;
}

type ExtensionPoint = keyof Plugins;

/**
 * The one public function of a plugin package. `config` is the plugin's own
 * section of the configuration, which it validates, throwing a `PortError` of
 * kind `Invalid`; it then registers the port it built. The server calls it at
 * startup for every plugin it lists, whether or not that plugin is selected.
 */
export type Register = (registry: PluginRegistry, config: unknown) => void;

const pluginName = z.string().min(1);
const selectionSchema = z.strictObject({
  forge: pluginName,
  agent: pluginName,
  sandbox: pluginName,
  store: pluginName,
});

/** The registered plugins, by extension point and name. */
export class PluginRegistry {
  private readonly ports: {
    readonly [Point in ExtensionPoint]: Map<string, Plugins[Point]>;
  } = {
    forge: new Map(),
    agent: new Map(),
    sandbox: new Map(),
    store: new Map(),
  };

  /** Registers a forge. Fails with `Conflict` if the name is taken. */
  forge(name: string, port: ForgePort): void {
    this.add("forge", name, port);
  }

  /** Registers an agent. Fails with `Conflict` if the name is taken. */
  agent(name: string, port: AgentPort): void {
    this.add("agent", name, port);
  }

  /** Registers a sandbox. Fails with `Conflict` if the name is taken. */
  sandbox(name: string, port: SandboxPort): void {
    this.add("sandbox", name, port);
  }

  /** Registers a store. Fails with `Conflict` if the name is taken. */
  store(name: string, port: StorePort): void {
    this.add("store", name, port);
  }

  /**
   * Returns the active plugins. `selection` is the `plugins` object of the
   * configuration, which names one plugin for each extension point and holds
   * nothing else. Fails with `Invalid` if it does not have that shape, and with
   * `NotFound` if it names a plugin that is not registered.
   */
  select(selection: unknown): Plugins {
    const names = selectionSchema.safeParse(selection);
    if (!names.success) {
      throw new PortError(
        "Invalid",
        "plugin selection must name one plugin for each extension point",
      );
    }
    const { forge, agent, sandbox, store } = names.data;
    return {
      forge: this.find("forge", forge),
      agent: this.find("agent", agent),
      sandbox: this.find("sandbox", sandbox),
      store: this.find("store", store),
    };
  }

  private add<Point extends ExtensionPoint>(
    point: Point,
    name: string,
    port: Plugins[Point],
  ): void {
    if (this.ports[point].has(name)) {
      throw new PortError("Conflict", `${point} plugin name already taken`);
    }
    this.ports[point].set(name, port);
  }

  private find<Point extends ExtensionPoint>(
    point: Point,
    name: string,
  ): Plugins[Point] {
    const port = this.ports[point].get(name);
    if (port === undefined) {
      throw new PortError("NotFound", `selected ${point} plugin`);
    }
    return port;
  }
}
