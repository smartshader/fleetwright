import type { RunAction, RunState } from "./run.ts";
import type { TaskAction, TaskState } from "./task.ts";

/** A configured limit that can be reached. */
export type LimitKind = "maxAttempts" | "maxReviewRounds";

/** A transition that a state machine does not allow, told apart by `subject`. */
export type RefusedTransition = {
  /** Marks a refused transition. */
  readonly kind: "InvalidTransition";
} & (
  | {
      /** A task refused it. */
      readonly subject: "task";
      /** The state the task was in. */
      readonly from: TaskState;
      /** The transition that was attempted. */
      readonly action: TaskAction;
    }
  | {
      /** A run refused it. */
      readonly subject: "run";
      /** The state the run was in. */
      readonly from: RunState;
      /** The transition that was attempted. */
      readonly action: RunAction;
    }
);

/** What a domain rule refused, told apart by `kind`. */
export type DomainErrorDetail =
  | RefusedTransition
  | {
      /** A configured limit has been reached. */
      readonly kind: "LimitReached";
      /** The limit that was reached. */
      readonly limit: LimitKind;
    }
  | {
      /** A value does not satisfy the rules for its field. */
      readonly kind: "InvalidValue";
      /** The field that was rejected. */
      readonly field: string;
      /** Why it was rejected, as fixed text that never repeats the value. */
      readonly reason: string;
    };

function describe(detail: DomainErrorDetail): string {
  switch (detail.kind) {
    case "InvalidTransition":
      return `${detail.subject} cannot ${detail.action} while ${detail.from}`;
    case "LimitReached":
      return `limit reached: ${detail.limit}`;
    case "InvalidValue":
      return `invalid ${detail.field}: ${detail.reason}`;
  }
}

/** An error raised by a domain rule. */
export class DomainError extends Error {
  /** The class name, as errors report it. */
  override readonly name = "DomainError";
  /** What was refused and why. */
  readonly detail: DomainErrorDetail;

  /** Builds the error and its message from what was refused. */
  constructor(detail: DomainErrorDetail) {
    super(describe(detail));
    this.detail = detail;
  }
}
