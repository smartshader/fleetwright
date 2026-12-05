import {
  toIssueNumber,
  type IssueNumber,
  type Repository,
} from "@fleetwright/domain";
import { PortError } from "../error.ts";
import {
  toPullRequestNumber,
  type ForgeEvent,
  type ForgePort,
  type Header,
  type IssueDetails,
  type IssueRef,
  type NewPullRequest,
  type PullRequestRef,
  type Status,
  type VerifiedDelivery,
} from "../forge.ts";
import { toDeliveryId } from "../store.ts";
import type { Delivery, ForgeSender, Signing } from "./forge-inbound-suite.ts";
import type { IssueSeed } from "./forge-issue-suite.ts";
import type { ForgeWriteWorld, PullRequestText } from "./forge-write-suite.ts";
import { settle } from "./settle.ts";

// Stands in for a real signature: it differs with the secret and every byte.
function sign(secret: string, body: Uint8Array): string {
  return `${secret}:${body.join(",")}`;
}

function sameRepo(a: Repository, b: Repository): boolean {
  return a.owner === b.owner && a.name === b.name;
}

function commentFor(status: Status): string {
  switch (status.kind) {
    case "started":
      return "started";
    case "pull_request_opened":
      return `opened pull request #${String(status.pullRequest.number)}`;
    case "failed":
      return `failed: ${status.reason}`;
  }
}

interface OpenedPullRequest {
  readonly ref: PullRequestRef;
  readonly wanted: NewPullRequest;
}

/**
 * A forge with one repository, for tests. It is also its own `ForgeSender` and
 * `ForgeWriteWorld`.
 */
export class InMemoryForge implements ForgePort, ForgeSender, ForgeWriteWorld {
  /** The one repository it holds. */
  readonly repository: Repository;
  /** The milestone it treats as active. */
  readonly activeMilestone = "active";
  // By body, which stands in for a payload.
  private readonly deliveries = new Map<string, ForgeEvent | null>();
  private readonly issues: IssueDetails[] = [];
  private readonly issueComments = new Map<IssueNumber, readonly string[]>();
  private readonly branches = new Set<string>();
  private readonly pullRequests: OpenedPullRequest[] = [];
  private sent = 0;

  /** An empty forge holding `repository`. */
  constructor(repository: Repository) {
    this.repository = repository;
  }

  /** Builds a delivery of `event` that this forge can read. */
  delivery(event: ForgeEvent | null, signing: Signing): Delivery {
    const delivery = this.send(signing);
    this.deliveries.set(new TextDecoder().decode(delivery.body), event);
    return delivery;
  }

  /** Builds a signed delivery whose payload this forge does not know. */
  unreadableDelivery(): Delivery {
    return this.send("valid");
  }

  /** Checks the signature and looks the payload up. */
  verifyDelivery(
    headers: readonly Header[],
    body: Uint8Array,
  ): Promise<VerifiedDelivery> {
    return settle(() => {
      const expected = sign("secret", body);
      if (!headers.some(({ value }) => value === expected)) {
        throw new PortError("Rejected", "bad signature");
      }
      const payload = new TextDecoder().decode(body);
      const event = this.deliveries.get(payload);
      if (event === undefined) {
        throw new PortError("Invalid", "unknown payload");
      }
      return { id: toDeliveryId(payload), event };
    });
  }

  /** Reads an issue. */
  fetchIssue(issue: IssueRef): Promise<IssueDetails> {
    return settle(() => this.storedIssue(issue));
  }

  /** Lists the eligible issues of `repo`. */
  eligibleIssues(repo: Repository): Promise<IssueDetails[]> {
    return settle(() =>
      this.issues.filter(
        (details) =>
          sameRepo(details.issue.repo, repo) &&
          !details.closed &&
          details.milestone === this.activeMilestone &&
          details.authorRole === "maintainer" &&
          details.labels.some((label) => label.startsWith("model:")),
      ),
    );
  }

  /** Opens a pull request from a pushed branch. */
  openPullRequest(wanted: NewPullRequest): Promise<PullRequestRef> {
    return settle(() => {
      const { repo } = this.storedIssue(wanted.issue).issue;
      const { branch } = wanted;
      if (!this.branches.has(branch)) {
        throw new PortError("NotFound", "branch");
      }
      if (this.pullRequests.some(({ ref }) => ref.branch === branch)) {
        throw new PortError("Conflict", "branch has a pull request");
      }
      const number = toPullRequestNumber(this.nextNumber());
      const ref = { repo, number, branch };
      this.pullRequests.push({ ref, wanted });
      return ref;
    });
  }

  /** Comments on an issue. */
  postStatus(issue: IssueRef, status: Status): Promise<void> {
    return settle(() => {
      const { number } = this.storedIssue(issue).issue;
      const comments = this.issueComments.get(number) ?? [];
      this.issueComments.set(number, [...comments, commentFor(status)]);
    });
  }

  /** Creates an issue. Issues and pull requests share a numbering from 1. */
  createIssue(text: string, seed: IssueSeed): Promise<IssueRef> {
    return settle(() => {
      const number = toIssueNumber(this.nextNumber());
      const issue = { repo: this.repository, number };
      this.issues.push({ ...seed, issue, title: text, body: text });
      return issue;
    });
  }

  /** Adds a branch. */
  pushBranch(branch: string): Promise<void> {
    return settle(() => {
      this.branches.add(branch);
    });
  }

  /** Reads the issue a pull request is linked to. */
  linkedIssue(pullRequest: PullRequestRef): Promise<IssueRef> {
    return settle(() => this.opened(pullRequest).issue);
  }

  /** Reads the title and description of a pull request. */
  pullRequestText(pullRequest: PullRequestRef): Promise<PullRequestText> {
    return settle(() => {
      const { title, body } = this.opened(pullRequest);
      return { title, body };
    });
  }

  /** Reads the comments on an issue. */
  comments(issue: IssueRef): Promise<string[]> {
    return settle(() => {
      const { number } = this.storedIssue(issue).issue;
      return [...(this.issueComments.get(number) ?? [])];
    });
  }

  private storedIssue({ repo, number }: IssueRef): IssueDetails {
    const found = this.issues.find(
      ({ issue }) => issue.number === number && sameRepo(issue.repo, repo),
    );
    if (found === undefined) throw new PortError("NotFound", "issue");
    return found;
  }

  private opened({ repo, number }: PullRequestRef): NewPullRequest {
    const found = this.pullRequests.find(
      ({ ref }) => ref.number === number && sameRepo(ref.repo, repo),
    );
    if (found === undefined) throw new PortError("NotFound", "pull request");
    return found.wanted;
  }

  private nextNumber(): number {
    return this.issues.length + this.pullRequests.length + 1;
  }

  private send(signing: Signing): Delivery {
    this.sent += 1;
    const body = new TextEncoder().encode(`delivery ${String(this.sent)}`);
    if (signing === "missing") return { headers: [], body };
    const secret = signing === "valid" ? "secret" : "another";
    return {
      headers: [{ name: "signature", value: sign(secret, body) }],
      body,
    };
  }
}
