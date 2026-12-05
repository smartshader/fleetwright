// The sandbox port. See docs/architecture/03-ports.md, "SandboxPort".
import type { IssueNumber, ModelName, Repository } from "@fleetwright/domain";
import type { AgentInvocation } from "./agent.ts";

/** Everything a sandbox needs to start one run. */
export interface RunSpec {
  /** The repository to work on. */
  readonly repo: Repository;
  /** The issue to work on. */
  readonly issue: IssueNumber;
  /** The branch to work on. */
  readonly branch: string;
  /** The model the agent must use. */
  readonly model: ModelName;
  /** Review comments or check failures that caused this run, if any. */
  readonly feedback: string | null;
  /** How to start the agent. */
  readonly invocation: AgentInvocation;
  /** A short-lived secret the run reports back with. Opaque to the core. */
  readonly runToken: string;
}

/** Names a started run within its sandbox. Plain data, so it can be stored. */
export interface SandboxHandle {
  /** The sandbox's own identifier, for example of a job. */
  readonly id: string;
}

/** Where a run is, as its sandbox sees it. */
export type SandboxStatus =
  "pending" | "running" | "succeeded" | "failed" | "timed_out" | "cancelled";

/** Runs tasks in isolation. Every operation fails by rejecting with a `PortError`. */
export interface SandboxPort {
  /** Starts a new run. */
  start(spec: RunSpec): Promise<SandboxHandle>;

  /** Reports where a run is. Fails with `NotFound` if there is no such run. */
  status(handle: SandboxHandle): Promise<SandboxStatus>;

  /**
   * Asks a pending or running run to stop. It ends as `cancelled`, possibly
   * only after this resolves. A finished run is left as it is. Fails with
   * `NotFound` if there is no such run.
   */
  cancel(handle: SandboxHandle): Promise<void>;
}
