import type { RunAction, RunState } from "./run.ts";

/** A configured limit that can be reached. */
export type LimitKind = "maxAttempts" | "maxReviewRounds";

/** What a domain rule refused, told apart by `kind`. */
export type DomainErrorDetail =
  | {
      /** A transition that the state machine does not allow. */
      readonly kind: "InvalidTransition";
      /** The state the run was in. */
      readonly from: RunState;
      /** The transition that was attempted. */
      readonly action: RunAction;
    }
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
      return `run cannot ${detail.action} while ${detail.from}`;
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
