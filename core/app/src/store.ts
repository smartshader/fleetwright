// The persistence port. See docs/architecture/03-ports.md, "StorePort".
import type {
  Run,
  RunId,
  Seq,
  Task,
  TaskId,
  TaskState,
  TraceEvent,
} from "@fleetwright/domain";
import { z } from "zod";
import { PortError } from "./error.ts";

const deliveryIdSchema = z.string().brand<"DeliveryId">();
/** The identifier a forge gives one webhook delivery. */
export type DeliveryId = z.output<typeof deliveryIdSchema>;

/** Validates a delivery identifier received from a forge. */
export function toDeliveryId(input: unknown): DeliveryId {
  const result = deliveryIdSchema.safeParse(input);
  if (result.success) return result.data;
  throw new PortError("Invalid", "delivery identifier must be a string");
}

/** Which tasks to list. An empty filter lists all of them. */
export interface TaskFilter {
  /** Only tasks in this state. */
  readonly state?: TaskState;
}

/**
 * Persistence. One plugin implements all of it. Every operation fails by
 * rejecting with a `PortError`.
 */
export interface StorePort {
  /**
   * Remembers a webhook delivery. Resolves to `true` if it was already seen.
   * Of concurrent calls with the same identifier, exactly one gets `false`.
   */
  recordDelivery(deliveryId: DeliveryId): Promise<boolean>;

  /**
   * Saves a new task in the `queued` state. Fails with `Invalid` if the task
   * is in another state, and with `Conflict` if its identifier is already
   * stored.
   */
  enqueue(task: Task): Promise<void>;

  /**
   * Atomically claims the `queued` or `requeued` task that was stored first,
   * and resolves to it in the `claimed` state. No two callers get the same
   * claim. Resolves to `null` if no task is waiting.
   */
  claimNext(): Promise<Task | null>;

  /** Persists a task as it is now, storing it if it is new. */
  saveTask(task: Task): Promise<void>;

  /**
   * Persists a run as it is now, storing it if it is new. Fails with
   * `NotFound` if its task is not stored.
   */
  saveRun(run: Run): Promise<void>;

  /**
   * Appends trace events to a run, all of them or none. Fails with `NotFound`
   * if the run is not stored, with `Invalid` if an event belongs to another
   * run, and with `Conflict` unless the sequence numbers carry on from the
   * last stored event, starting at `firstSeq`, without gaps.
   */
  appendEvents(runId: RunId, events: readonly TraceEvent[]): Promise<void>;

  /** Reads a task. Fails with `NotFound` if it is not stored. */
  task(id: TaskId): Promise<Task>;

  /** Reads a run. Fails with `NotFound` if it is not stored. */
  run(id: RunId): Promise<Run>;

  /** Lists the tasks that match `filter`, in the order they were first stored. */
  tasks(filter: TaskFilter): Promise<Task[]>;

  /**
   * Reads a run's events in `seq` order, only those after `afterSeq` if it is
   * given. Fails with `NotFound` if the run is not stored.
   */
  events(runId: RunId, afterSeq?: Seq): Promise<TraceEvent[]>;
}
