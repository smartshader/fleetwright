// See docs/architecture/02-domain.md, "Run".
import { z } from "zod";
import { DomainError } from "./error.ts";
import type { Limits } from "./limits.ts";
import { parse, positiveUint32 } from "./parse.ts";
import type { RunId, TaskId } from "./values.ts";
import { runIdSchema, taskIdSchema } from "./values.ts";

const attemptSchema = positiveUint32.brand<"Attempt">();
/** The number of a run within its task: 1 for the first, then counting up. */
export type Attempt = z.output<typeof attemptSchema>;

/** Validates an attempt number. */
export function toAttempt(input: unknown): Attempt {
  return parse(attemptSchema, input, "attempt");
}

/** The attempt after `attempt`, if `maxAttempts` allows one. */
export function nextAttempt(attempt: Attempt, limits: Limits): Attempt {
  if (attempt >= limits.maxAttempts) {
    throw new DomainError({ kind: "LimitReached", limit: "maxAttempts" });
  }
  return toAttempt(attempt + 1);
}

const states = [
  "starting",
  "running",
  "succeeded",
  "failed",
  "timed_out",
] as const;

/** Where a run is in its life cycle. Runs only move forward. */
export type RunState = (typeof states)[number];

/** A run transition, named in errors. */
export type RunAction = "start" | "succeed" | "fail" | "time out";

/** Whether no further transition is possible from `state`. */
export function isTerminalRunState(state: RunState): boolean {
  return state !== "starting" && state !== "running";
}

// No rule ties one field to another, so any combination is a valid run.
const runSchema = z.object(
  {
    id: runIdSchema,
    taskId: taskIdSchema,
    attempt: attemptSchema,
    feedback: z.string("must be a string or null").nullable(),
    state: z.enum(states, "must be a run state"),
  },
  "must be an object",
);

/** Every field of a run, as it is stored. */
export type StoredRun = z.output<typeof runSchema>;

/** The fields needed to create a run. The caller generates the identifier. */
export type NewRun = Readonly<Omit<StoredRun, "state">>;

/** One attempt at a task. State changes only through the transition methods. */
export class Run {
  private readonly stored: Readonly<StoredRun>;

  private constructor(stored: Readonly<StoredRun>) {
    this.stored = stored;
  }

  /** Creates a run in the `starting` state. */
  static create({ id, taskId, attempt, feedback }: NewRun): Run {
    return new Run({ id, taskId, attempt, feedback, state: "starting" });
  }

  /** Rebuilds a stored run. */
  static restore(input: unknown): Run {
    return new Run(parse(runSchema, input, "run"));
  }

  /** Run identifier. */
  get id(): RunId {
    return this.stored.id;
  }

  /** The task this run belongs to. */
  get taskId(): TaskId {
    return this.stored.taskId;
  }

  /** Which attempt at the task this is. */
  get attempt(): Attempt {
    return this.stored.attempt;
  }

  /** Review comments or check failures that caused this run, if any. */
  get feedback(): string | null {
    return this.stored.feedback;
  }

  /** The current state. */
  get state(): RunState {
    return this.stored.state;
  }

  /** `starting -> running`: the sandbox reports the run started. */
  start(): Run {
    return this.transition("start", ["starting"], "running");
  }

  /** `running -> succeeded`: the run produced a pull request. */
  succeed(): Run {
    return this.transition("succeed", ["running"], "succeeded");
  }

  /** `starting | running -> failed`: it could not start or ended in error. */
  fail(): Run {
    return this.transition("fail", ["starting", "running"], "failed");
  }

  /** `running -> timed_out`: the sandbox stopped the run at its timeout. */
  timeOut(): Run {
    return this.transition("time out", ["running"], "timed_out");
  }

  /** The plain data to store. */
  toStored(): StoredRun {
    return { ...this.stored };
  }

  private transition(
    action: RunAction,
    allowedFrom: readonly RunState[],
    to: RunState,
  ): Run {
    const from = this.state;
    if (!allowedFrom.includes(from)) {
      throw new DomainError({
        kind: "InvalidTransition",
        subject: "run",
        from,
        action,
      });
    }
    return new Run({ ...this.stored, state: to });
  }
}
