import type {
  Run,
  RunId,
  Seq,
  Task,
  TaskId,
  TraceEvent,
} from "@fleetwright/domain";
import { PortError } from "../error.ts";
import type { DeliveryId, StorePort, TaskFilter } from "../store.ts";

// Runs `operation` at once and without interruption, so it is atomic, and
// turns what it throws into a rejection.
function settle<T>(operation: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(operation());
  });
}

/** An in-memory store, empty when made, for tests. */
export class InMemoryStore implements StorePort {
  private readonly deliveries = new Set<DeliveryId>();
  // A map keeps a replaced entry in its place: the order of first storage.
  private readonly storedTasks = new Map<TaskId, Task>();
  private readonly runs = new Map<RunId, Run>();
  private readonly runEvents = new Map<RunId, readonly TraceEvent[]>();

  /** Remembers a delivery and tells whether it was already seen. */
  recordDelivery(deliveryId: DeliveryId): Promise<boolean> {
    return settle(() => {
      const seen = this.deliveries.has(deliveryId);
      this.deliveries.add(deliveryId);
      return seen;
    });
  }

  /** Saves a new queued task. */
  enqueue(task: Task): Promise<void> {
    return settle(() => {
      if (task.state !== "queued") {
        throw new PortError("Invalid", "only a queued task can be enqueued");
      }
      if (this.storedTasks.has(task.id)) {
        throw new PortError("Conflict", "task already stored");
      }
      this.storedTasks.set(task.id, task);
    });
  }

  /** Claims the waiting task that was stored first. */
  claimNext(): Promise<Task | null> {
    return settle(() => {
      const waiting = [...this.storedTasks.values()].find(
        ({ state }) => state === "queued" || state === "requeued",
      );
      if (waiting === undefined) return null;
      const claimed = waiting.claim();
      this.storedTasks.set(claimed.id, claimed);
      return claimed;
    });
  }

  /** Persists a task. */
  saveTask(task: Task): Promise<void> {
    return settle(() => {
      this.storedTasks.set(task.id, task);
    });
  }

  /** Persists a run of a stored task. */
  saveRun(run: Run): Promise<void> {
    return settle(() => {
      this.storedTask(run.taskId);
      this.runs.set(run.id, run);
    });
  }

  /** Appends events to a run, all of them or none. */
  appendEvents(runId: RunId, events: readonly TraceEvent[]): Promise<void> {
    return settle(() => {
      const stored = this.eventsOf(runId);
      if (events.some((event) => event.runId !== runId)) {
        throw new PortError("Invalid", "event belongs to another run");
      }
      // Stored events have no gaps, so their count is the last `seq`.
      if (events.some((event, at) => event.seq !== stored.length + at + 1)) {
        throw new PortError("Conflict", "event out of sequence");
      }
      this.runEvents.set(runId, [...stored, ...events]);
    });
  }

  /** Reads a task. */
  task(id: TaskId): Promise<Task> {
    return settle(() => this.storedTask(id));
  }

  /** Reads a run. */
  run(id: RunId): Promise<Run> {
    return settle(() => this.storedRun(id));
  }

  /** Lists tasks in the order they were first stored. */
  tasks({ state }: TaskFilter): Promise<Task[]> {
    return settle(() =>
      [...this.storedTasks.values()].filter(
        (task) => state === undefined || task.state === state,
      ),
    );
  }

  /** Reads a run's events in `seq` order. */
  events(runId: RunId, afterSeq?: Seq): Promise<TraceEvent[]> {
    return settle(() =>
      this.eventsOf(runId).filter(
        (event) => afterSeq === undefined || event.seq > afterSeq,
      ),
    );
  }

  private storedTask(id: TaskId): Task {
    const task = this.storedTasks.get(id);
    if (task === undefined) throw new PortError("NotFound", "task");
    return task;
  }

  private storedRun(id: RunId): Run {
    const run = this.runs.get(id);
    if (run === undefined) throw new PortError("NotFound", "run");
    return run;
  }

  private eventsOf(runId: RunId): readonly TraceEvent[] {
    this.storedRun(runId);
    return this.runEvents.get(runId) ?? [];
  }
}
