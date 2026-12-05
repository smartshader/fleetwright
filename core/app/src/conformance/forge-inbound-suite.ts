// The conformance suite for the inbound half of ForgePort: webhooks.
import { toIssueNumber, toRepository } from "@fleetwright/domain";
import { describe, expect, it } from "vitest";
import {
  toPullRequestNumber,
  type AuthorRole,
  type ForgeEvent,
  type ForgePort,
  type Header,
} from "../forge.ts";
import type { DeliveryId } from "../store.ts";
import { expectFails } from "./expect-fails.ts";

/**
 * How a test delivery is signed: with the secret the forge under test expects,
 * with another secret, or not at all.
 */
export type Signing = "valid" | "wrong_secret" | "missing";

/** A webhook delivery as it arrives. */
export interface Delivery {
  /** Its headers. */
  readonly headers: readonly Header[];
  /** Its payload. */
  readonly body: Uint8Array;
}

/** Plays the forge sending webhooks. */
export interface ForgeSender {
  /** Builds a new delivery of `event`, or, for `null`, of something ignored. */
  delivery(event: ForgeEvent | null, signing: Signing): Delivery;
  /** Builds a validly signed delivery with a payload that cannot be read. */
  unreadableDelivery(): Delivery;
}

/** A forge under test, and whatever sends it webhooks. */
export interface InboundSubject {
  /** The forge. */
  readonly forge: ForgePort;
  /** Its sender. */
  readonly sender: ForgeSender;
}

const repo = toRepository({ owner: "owner", name: "repo" });
const issue = { repo, number: toIssueNumber(4) };
const pullRequest = { repo, number: toPullRequestNumber(5), branch: "task" };

function comment(authorRole: AuthorRole): ForgeEvent {
  const body = "please rename this";
  return { kind: "review_comment", pullRequest, authorRole, body };
}

function closed(merged: boolean): ForgeEvent {
  return { kind: "pull_request_closed", pullRequest, merged };
}

// Every kind of event, and `null` for one the core ignores.
const events: readonly (ForgeEvent | null)[] = [
  { kind: "issue_changed", issue },
  { kind: "issue_closed", issue },
  {
    kind: "check_failed",
    pullRequest,
    check: "check",
    summary: "one test failed",
  },
  comment("maintainer"),
  comment("other"),
  closed(true),
  closed(false),
  null,
];

/** Checks that signed deliveries are read, and keep their identifiers. */
export async function checkDeliveries({
  forge,
  sender,
}: InboundSubject): Promise<void> {
  const seen = new Set<DeliveryId>();
  for (const event of events) {
    const { headers, body } = sender.delivery(event, "valid");
    const first = await forge.verifyDelivery(headers, body);
    expect(first.event, `reads ${JSON.stringify(event)}`).toEqual(event);
    const again = await forge.verifyDelivery(headers, body);
    expect(again, "a redelivery keeps its identifier").toEqual(first);
    expect(seen, "deliveries differ").not.toContain(first.id);
    seen.add(first.id);
  }
}

/** Checks that unsigned, wrongly signed and altered deliveries are refused. */
export async function checkSignatures({
  forge,
  sender,
}: InboundSubject): Promise<void> {
  for (const event of events) {
    for (const signing of ["wrong_secret", "missing"] as const) {
      const { headers, body } = sender.delivery(event, signing);
      await expectFails(forge.verifyDelivery(headers, body), "Rejected");
    }
    const { headers, body } = sender.delivery(event, "valid");
    const tampered = new Uint8Array([...body, " ".charCodeAt(0)]);
    await expectFails(forge.verifyDelivery(headers, tampered), "Rejected");
  }
}

/** Checks that a signed payload that cannot be read is reported. */
export async function checkUnreadable({
  forge,
  sender,
}: InboundSubject): Promise<void> {
  const { headers, body } = sender.unreadableDelivery();
  await expectFails(forge.verifyDelivery(headers, body), "Invalid");
}

/** Checks `verifyDelivery`. `make` gives a new forge for each test. */
export function forgeInboundSuite(
  make: () => InboundSubject | Promise<InboundSubject>,
): void {
  describe("forge webhooks", () => {
    it("reads signed deliveries and keeps their identifiers", async () => {
      await checkDeliveries(await make());
    });

    it("rejects unsigned, wrongly signed and altered deliveries", async () => {
      await checkSignatures(await make());
    });

    it("reports a signed payload it cannot read as invalid", async () => {
      await checkUnreadable(await make());
    });
  });
}
