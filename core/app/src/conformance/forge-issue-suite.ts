// The conformance suite for the issue reads of ForgePort.
import {
  toIssueNumber,
  type IssueNumber,
  type Repository,
} from "@fleetwright/domain";
import { describe, expect, it } from "vitest";
import type { AuthorRole, ForgePort, IssueRef } from "../forge.ts";
import { expectFails } from "./expect-fails.ts";

/** An issue for a `ForgeWorld` to create. */
export interface IssueSeed {
  /** Its labels. */
  readonly labels: readonly string[];
  /** Its milestone, or `null` for none. */
  readonly milestone: string | null;
  /** The role of its author. */
  readonly authorRole: AuthorRole;
  /** The issues it depends on, recorded however the forge records them. */
  readonly dependsOn: readonly IssueNumber[];
  /** Whether it is closed. */
  readonly closed: boolean;
}

/** Sets up a throwaway repository on the forge. */
export interface ForgeWorld {
  /** The repository. It starts with no issues. */
  readonly repository: Repository;
  /** The name of the milestone the forge treats as active. */
  readonly activeMilestone: string;
  /** Creates an issue with the given title and body text. */
  createIssue(text: string, seed: IssueSeed): Promise<IssueRef>;
}

/** A forge under test, and the repository it reads. */
export interface IssueSubject {
  /** The forge. */
  readonly forge: ForgePort;
  /** The repository. */
  readonly world: ForgeWorld;
}

function eligibleSeed(world: ForgeWorld): IssueSeed {
  return {
    labels: ["bug", "model: sonnet-5.5"],
    milestone: world.activeMilestone,
    authorRole: "maintainer",
    dependsOn: [],
    closed: false,
  };
}

// Creates issues that each miss one condition, and returns their numbers.
async function ineligibleIssues({
  forge,
  world,
}: IssueSubject): Promise<IssueNumber[]> {
  const eligible = eligibleSeed(world);
  const seeds: IssueSeed[] = [
    { ...eligible, labels: ["bug"] },
    { ...eligible, milestone: null },
    { ...eligible, milestone: "not the active one" },
    { ...eligible, authorRole: "other" },
    { ...eligible, closed: true },
  ];
  const numbers: IssueNumber[] = [];
  for (const seed of seeds) {
    const issue = await world.createIssue("not eligible", seed);
    const { authorRole, closed } = await forge.fetchIssue(issue);
    expect({ authorRole, closed }).toEqual({
      authorRole: seed.authorRole,
      closed: seed.closed,
    });
    numbers.push(issue.number);
  }
  return numbers;
}

/** Checks `fetchIssue` and `eligibleIssues`. `make` gives a new subject. */
export function forgeIssueSuite(
  make: () => IssueSubject | Promise<IssueSubject>,
): void {
  describe("forge issue reads", () => {
    it("lists nothing and finds no issue in an empty repository", async () => {
      const { forge, world } = await make();
      const repo = world.repository;
      expect(await forge.eligibleIssues(repo)).toEqual([]);
      const missing = { repo, number: toIssueNumber(999_999) };
      await expectFails(forge.fetchIssue(missing), "NotFound");
    });

    it("reads issues back and lists only the eligible one", async () => {
      const subject = await make();
      const { forge, world } = subject;
      const dependsOn = (await ineligibleIssues(subject)).slice(0, 2);
      const seed = { ...eligibleSeed(world), dependsOn };
      const issue = await world.createIssue("eligible", seed);

      const found = await forge.fetchIssue(issue);
      expect(await forge.eligibleIssues(world.repository)).toEqual([found]);
      expect({ ...found, labels: [...found.labels].sort() }).toEqual({
        ...seed,
        issue,
        title: "eligible",
        body: expect.stringContaining("eligible") as string,
      });
    });
  });
}
