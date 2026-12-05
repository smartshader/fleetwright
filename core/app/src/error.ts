// See docs/architecture/06-errors.md.
import type { DomainError } from "@fleetwright/domain";

const descriptions = {
  NotFound: "not found",
  Conflict: "conflict",
  Rejected: "rejected",
  Unavailable: "unavailable",
  Invalid: "invalid",
} as const;

/**
 * Why a port failed: the thing asked for does not exist (`NotFound`), the
 * request clashes with what is already there (`Conflict`), the other side
 * refused it (`Rejected`) or cannot answer now (`Unavailable`, the only kind
 * worth retrying), or the request or its data is not valid (`Invalid`).
 */
export type PortErrorKind = keyof typeof descriptions;

/** An error thrown by a port. Plugins map their library's errors to a kind. */
export class PortError extends Error {
  /** The class name, as errors report it. */
  override readonly name = "PortError";
  /** Why the port failed. */
  readonly kind: PortErrorKind;
  /** Fixed text written in the code, so that no secret can end up in it. */
  readonly reason: string;

  /** Builds the error and its message from the kind and the reason. */
  constructor(kind: PortErrorKind, reason: string) {
    super(`${descriptions[kind]}: ${reason}`);
    this.kind = kind;
    this.reason = reason;
  }
}

/** An error thrown by a use case. */
export class AppError extends Error {
  /** The class name, as errors report it. */
  override readonly name = "AppError";
  /** The domain rule that was broken, or the port that failed. */
  override readonly cause: DomainError | PortError;

  /** Wraps a domain or port error, keeping its message. */
  constructor(cause: DomainError | PortError) {
    super(cause.message);
    this.cause = cause;
  }
}
