import {
  checkDeliveries,
  checkUnreadable,
  forgeInboundSuite,
  forgeIssueSuite,
  InMemoryForge,
  type ForgeSender,
} from "@fleetwright/app/conformance";
import { toRepository } from "@fleetwright/domain";
import { describe, expect, it } from "vitest";

const newForge = () =>
  new InMemoryForge(toRepository({ owner: "owner", name: "repo" }));

forgeInboundSuite(() => {
  const forge = newForge();
  return { forge, sender: forge };
});

forgeIssueSuite(() => {
  const forge = newForge();
  return { forge, world: forge };
});

describe("the forge webhook suite", () => {
  it("catches a hardcoded author role", async () => {
    const forge = newForge();
    // Sends what a forge that never reads an author's role would make of it.
    const sender: ForgeSender = {
      delivery: (event, signing) =>
        forge.delivery(
          event?.kind === "review_comment"
            ? { ...event, authorRole: "maintainer" }
            : event,
          signing,
        ),
      unreadableDelivery: () => forge.unreadableDelivery(),
    };
    await expect(checkDeliveries({ forge, sender })).rejects.toThrow(
      '"authorRole":"other"',
    );
  });

  it("catches an ignored unreadable payload", async () => {
    const forge = newForge();
    const sender: ForgeSender = {
      delivery: (event, signing) => forge.delivery(event, signing),
      unreadableDelivery: () => forge.delivery(null, "valid"),
    };
    await expect(checkUnreadable({ forge, sender })).rejects.toThrow(
      "instead of rejecting",
    );
  });
});
