// The coding agent port. See docs/architecture/03-ports.md, "AgentPort".
import type { ModelName, Task, TraceBody } from "@fleetwright/domain";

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

/**
 * One kind of coding agent. It starts no process and is pure: the same input
 * gives the same result.
 */
export interface AgentPort {
  /**
   * Builds the invocation for a task, with the task's model. Review comments or
   * check failures in `feedback` become part of the prompt.
   */
  invocation(task: Task, feedback: string | null): AgentInvocation;

  /**
   * Turns one line of raw output into zero or more trace events, without the
   * run, position and time that only the caller knows. A line it does not
   * recognise becomes an `agent.message` holding that line.
   */
  parseEvent(raw: string): TraceBody[];
}
