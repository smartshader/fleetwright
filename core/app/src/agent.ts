// The coding agent port. See docs/architecture/03-ports.md, "AgentPort".
import type { ModelName } from "@fleetwright/domain";

/** How to start an agent, for a sandbox to carry out. */
export interface AgentInvocation {
  /** The program to run. */
  readonly command: string;
  /** Its arguments. */
  readonly args: readonly string[];
  /** The model the agent must use. */
  readonly model: ModelName;
  /** What the agent is asked to do. */
  readonly prompt: string;
  /** The names of the secrets it needs, never their values. */
  readonly secretNames: readonly string[];
}
