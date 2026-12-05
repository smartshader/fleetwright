import { toIssueNumber, type Repository } from "@fleetwright/domain";
import { PortError } from "../error.ts";
import type {
  ForgeEvent,
  ForgePort,
  Header,
  IssueDetails,
  IssueRef,
  VerifiedDelivery,
} from "../forge.ts";
import { toDeliveryId } from "../store.ts";
import type { Delivery, ForgeSender, Signing } from "./forge-inbound-suite.ts";
import type { ForgeWorld, IssueSeed } from "./forge-issue-suite.ts";
import { settle } from "./memory-store.ts";

// Stands in for a real signature: it differs with the secret and every byte.
function sign(secret: string, body: Uint8Array): string {
  return `${secret}:${body.join(",")}`;
}

function sameRepo(a: Repository, b: Repository): boolean {
  return a.owner === b.owner && a.name === b.name;
}

/**
 * A forge with one repository, for tests. It is also its own `ForgeSender` and
 * `ForgeWorld`.
 */
export class InMemoryForge implements ForgePort, ForgeSender, ForgeWorld {
  /** The one repository it holds. */
  readonly repository: Repository;
  /** The milestone it treats as active. */
  readonly activeMilestone = "active";
  // By body, which stands in for a payload.
  private readonly deliveries = new Map<string, ForgeEvent | null>();
  private readonly issues: IssueDetails[] = [];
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
  fetchIssue({ repo, number }: IssueRef): Promise<IssueDetails> {
    return settle(() => {
      const found = this.issues.find(
        ({ issue }) => issue.number === number && sameRepo(issue.repo, repo),
      );
      if (found === undefined) throw new PortError("NotFound", "issue");
      return found;
    });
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

  /** Creates an issue, numbered from 1. */
  createIssue(text: string, seed: IssueSeed): Promise<IssueRef> {
    return settle(() => {
      const number = toIssueNumber(this.issues.length + 1);
      const issue = { repo: this.repository, number };
      this.issues.push({ ...seed, issue, title: text, body: text });
      return issue;
    });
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
