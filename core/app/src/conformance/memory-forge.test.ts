import {
  checkDeliveries,
  checkPullRequest,
  checkStatuses,
  checkUnreadable,
  forgeInboundSuite,
  forgeIssueSuite,
  forgeWriteSuite,
  InMemoryForge,
  type ForgeSender,
  type ForgeWriteWorld,
} from "@fleetwright/app/conformance";
import { toRepository } from "@fleetwright/domain";
import { chai, describe, expect, it } from "vitest";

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

forgeWriteSuite(() => {
  const forge = newForge();
  return { forge, world: forge };
});

// Reads back what a forge that loses something on a write would hold.
function lossyWorld(
  forge: InMemoryForge,
  loss: "title" | "body" | "number sign",
): ForgeWriteWorld {
  return {
    repository: forge.repository,
    activeMilestone: forge.activeMilestone,
    createIssue: (text, seed) => forge.createIssue(text, seed),
    pushBranch: (branch) => forge.pushBranch(branch),
    linkedIssue: (pullRequest) => forge.linkedIssue(pullRequest),
    pullRequestText: async (pullRequest) => {
      const text = await forge.pullRequestText(pullRequest);
      return loss === "number sign" ? text : { ...text, [loss]: "" };
    },
    comments: async (issue) => {
      const comments = await forge.comments(issue);
      return loss === "number sign"
        ? comments.map((comment) => comment.replace("#", ""))
        : comments;
    },
  };
}

describe("the forge write suite", () => {
  it.each([
    ["title", checkPullRequest, "the title reaches the forge"],
    ["body", checkPullRequest, "the body reaches the forge"],
    ["number sign", checkStatuses, "names the pull request"],
  ] as const)("catches a lost %s", async (loss, check, message) => {
    const forge = newForge();
    const world = lossyWorld(forge, loss);
    await expect(check({ forge, world })).rejects.toThrow(message);
  });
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
    await expect(checkUnreadable({ forge, sender })).rejects.toBeInstanceOf(
      chai.AssertionError,
    );
  });
});
