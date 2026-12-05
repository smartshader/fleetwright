import { PortError } from "../error.ts";
import type {
  RunSpec,
  SandboxHandle,
  SandboxPort,
  SandboxStatus,
} from "../sandbox.ts";
import type { SandboxOutcome, SandboxWorld } from "./sandbox-suite.ts";
import { settle } from "./settle.ts";

interface StartedRun {
  readonly spec: RunSpec;
  readonly status: SandboxStatus;
  readonly cancelRequested: boolean;
}

/**
 * A sandbox that runs nothing, for tests. It is also its own `SandboxWorld`. As
 * with a real one, a cancel takes effect later: at `settleCancel`.
 */
export class InMemorySandbox implements SandboxPort, SandboxWorld {
  private readonly runs = new Map<string, StartedRun>();

  /** Records a new pending run. */
  start(spec: RunSpec): Promise<SandboxHandle> {
    return settle(() => {
      const id = `run-${String(this.runs.size + 1)}`;
      this.runs.set(id, { spec, status: "pending", cancelRequested: false });
      return { id };
    });
  }

  /** Reports where a run is. */
  status(handle: SandboxHandle): Promise<SandboxStatus> {
    return settle(() => this.started(handle).status);
  }

  /** Notes that a run should stop. */
  cancel(handle: SandboxHandle): Promise<void> {
    return this.update(handle, { cancelRequested: true });
  }

  /** Makes a run start running. */
  begin(handle: SandboxHandle): Promise<void> {
    return this.update(handle, { status: "running" });
  }

  /** Ends a run. */
  finish(handle: SandboxHandle, outcome: SandboxOutcome): Promise<void> {
    return this.update(handle, { status: outcome });
  }

  /** Stops a run that was asked to stop before it finished. */
  settleCancel(handle: SandboxHandle): Promise<void> {
    return settle(() => {
      const { status, cancelRequested } = this.started(handle);
      if (cancelRequested && (status === "pending" || status === "running")) {
        this.change(handle, { status: "cancelled" });
      }
    });
  }

  /** What a run was started with. */
  launched(handle: SandboxHandle): Promise<RunSpec> {
    return settle(() => this.started(handle).spec);
  }

  /** A handle that names no run. */
  unknownHandle(): SandboxHandle {
    return { id: "run-0" };
  }

  private update(
    handle: SandboxHandle,
    changes: Partial<StartedRun>,
  ): Promise<void> {
    return settle(() => {
      this.change(handle, changes);
    });
  }

  private change(handle: SandboxHandle, changes: Partial<StartedRun>): void {
    this.runs.set(handle.id, { ...this.started(handle), ...changes });
  }

  private started({ id }: SandboxHandle): StartedRun {
    const run = this.runs.get(id);
    if (run === undefined) throw new PortError("NotFound", "run");
    return run;
  }
}
