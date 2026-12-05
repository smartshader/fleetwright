// The code host port. See docs/architecture/03-ports.md, "ForgePort".
import type { IssueNumber, Repository } from "@fleetwright/domain";
import { z } from "zod";
import { PortError } from "./error.ts";
import type { DeliveryId } from "./store.ts";

const pullRequestNumberSchema = z.int().positive().brand<"PullRequestNumber">();
/** A pull request number on the forge. Never zero. */
export type PullRequestNumber = z.output<typeof pullRequestNumberSchema>;

/** Validates a pull request number received from a forge. */
export function toPullRequestNumber(input: unknown): PullRequestNumber {
  const result = pullRequestNumberSchema.safeParse(input);
  if (result.success) return result.data;
  throw new PortError("Invalid", "pull request number must be positive");
}

/** One HTTP header of a webhook delivery. */
export interface Header {
  /** The header name, as received. */
  readonly name: string;
  /** The header value. */
  readonly value: string;
}

/** An issue on the forge. */
export interface IssueRef {
  /** The repository the issue belongs to. */
  readonly repo: Repository;
  /** The issue number. */
  readonly number: IssueNumber;
}

/** A pull request on the forge. */
export interface PullRequestRef {
  /** The repository the pull request belongs to. */
  readonly repo: Repository;
  /** The pull request number. */
  readonly number: PullRequestNumber;
  /** The branch it was opened from. */
  readonly branch: string;
}

/**
 * Whether an author's text may be trusted: they maintain the repository, or
 * they are anyone else, whose text is untrusted input.
 */
export type AuthorRole = "maintainer" | "other";

/** Something that happened on the forge that the core acts on. */
export type ForgeEvent =
  | {
      /** An issue was opened or changed, or was closed. */
      readonly kind: "issue_changed" | "issue_closed";
      /** The issue. */
      readonly issue: IssueRef;
    }
  | {
      /** A check failed on a pull request. */
      readonly kind: "check_failed";
      /** The pull request. */
      readonly pullRequest: PullRequestRef;
      /** The name of the check. */
      readonly check: string;
      /** What the check reported. */
      readonly summary: string;
    }
  | {
      /** A reviewer commented on a pull request. */
      readonly kind: "review_comment";
      /** The pull request. */
      readonly pullRequest: PullRequestRef;
      /** The role of whoever wrote the comment. */
      readonly authorRole: AuthorRole;
      /** The comment text. */
      readonly body: string;
    }
  | {
      /** A pull request was merged or closed. */
      readonly kind: "pull_request_closed";
      /** The pull request. */
      readonly pullRequest: PullRequestRef;
      /** Whether it was merged. */
      readonly merged: boolean;
    };

/** A webhook delivery whose signature checked out. */
export interface VerifiedDelivery {
  /** The same for every redelivery, for `StorePort.recordDelivery`. */
  readonly id: DeliveryId;
  /** What happened, or `null` for anything the core ignores. */
  readonly event: ForgeEvent | null;
}

/** An issue as the forge holds it. */
export interface IssueDetails {
  /** The issue. */
  readonly issue: IssueRef;
  /** Its title. */
  readonly title: string;
  /** Its body. */
  readonly body: string;
  /** Whether it is closed rather than open. */
  readonly closed: boolean;
  /** The names of its labels. */
  readonly labels: readonly string[];
  /** The name of its milestone, or `null` if it is in none. */
  readonly milestone: string | null;
  /** The role of whoever wrote it. */
  readonly authorRole: AuthorRole;
  /** The issues in the same repository that it depends on. */
  readonly dependsOn: readonly IssueNumber[];
}

/** A pull request to open. */
export interface NewPullRequest {
  /** The issue to link it to. */
  readonly issue: IssueRef;
  /** The task branch to open it from. */
  readonly branch: string;
  /** Its title. */
  readonly title: string;
  /** Its description. */
  readonly body: string;
}

/** Progress to report on an issue. */
export type Status =
  | {
      /** Work has started. */
      readonly kind: "started";
    }
  | {
      /** A pull request is open. */
      readonly kind: "pull_request_opened";
      /** The pull request. */
      readonly pullRequest: PullRequestRef;
    }
  | {
      /** The work failed. */
      readonly kind: "failed";
      /** Why. It is published on the forge, so it must hold no secret. */
      readonly reason: string;
    };

/** The code host. Every operation fails by rejecting with a `PortError`. */
export interface ForgePort {
  /**
   * Checks a webhook signature and reads the payload. Fails with `Rejected` if
   * it is unsigned or wrongly signed, and with `Invalid` if it is signed but
   * cannot be read.
   */
  verifyDelivery(
    headers: readonly Header[],
    body: Uint8Array,
  ): Promise<VerifiedDelivery>;

  /** Reads an issue, open or closed. Fails with `NotFound` if there is none. */
  fetchIssue(issue: IssueRef): Promise<IssueDetails>;

  /**
   * Lists the open issues in the active milestone that carry a model label and
   * were written by a maintainer, in no particular order.
   */
  eligibleIssues(repo: Repository): Promise<IssueDetails[]>;

  /**
   * Opens a pull request from a task branch, linked to its issue. Fails with
   * `NotFound` if the issue or the branch does not exist, and with `Conflict`
   * if the branch already has an open pull request.
   */
  openPullRequest(newPullRequest: NewPullRequest): Promise<PullRequestRef>;

  /** Comments on an issue. Fails with `NotFound` if there is none. */
  postStatus(issue: IssueRef, status: Status): Promise<void>;
}
