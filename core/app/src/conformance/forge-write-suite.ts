// The conformance suite for the writes of ForgePort.
import { toIssueNumber } from "@fleetwright/domain";
import { describe, expect, it } from "vitest";
import type {
  ForgePort,
  IssueRef,
  NewPullRequest,
  PullRequestRef,
  Status,
} from "../forge.ts";
import { expectFails } from "./expect-fails.ts";
import type { ForgeWorld } from "./forge-issue-suite.ts";

/** The title and description of a pull request. */
export interface PullRequestText {
  /** Its title. */
  readonly title: string;
  /** Its description. */
  readonly body: string;
}

/** Sets up and inspects a throwaway repository that the forge writes to. */
export interface ForgeWriteWorld extends ForgeWorld {
  /** Pushes a new branch that a pull request can be opened from. */
  pushBranch(branch: string): Promise<void>;
  /** The issue a pull request is linked to. */
  linkedIssue(pullRequest: PullRequestRef): Promise<IssueRef>;
  /** The title and description of a pull request. */
  pullRequestText(pullRequest: PullRequestRef): Promise<PullRequestText>;
  /** The text of the comments on an issue, oldest first. */
  comments(issue: IssueRef): Promise<string[]>;
}

/** A forge under test, and the repository it writes to. */
export interface WriteSubject {
  /** The forge. */
  readonly forge: ForgePort;
  /** The repository. */
  readonly world: ForgeWriteWorld;
}

function missingIssue({ repository }: ForgeWorld): IssueRef {
  return { repo: repository, number: toIssueNumber(999_999) };
}

// In no milestone, so that it never shows up as eligible.
async function newPullRequest(world: ForgeWorld): Promise<NewPullRequest> {
  const issue = await world.createIssue("to be worked on", {
    labels: [],
    milestone: null,
    authorRole: "maintainer",
    dependsOn: [],
    closed: false,
  });
  return {
    issue,
    branch: "fleetwright/conformance",
    title: "title",
    body: "body",
  };
}

/** Checks that a pull request is opened as asked, and linked to its issue. */
export async function checkPullRequest({
  forge,
  world,
}: WriteSubject): Promise<void> {
  const wanted = await newPullRequest(world);
  await world.pushBranch(wanted.branch);
  const opened = await forge.openPullRequest(wanted);
  const { repo } = wanted.issue;
  expect(opened).toMatchObject({ repo, branch: wanted.branch });
  expect(await world.linkedIssue(opened)).toEqual(wanted.issue);
  const { title, body } = await world.pullRequestText(opened);
  expect(title, "the title reaches the forge").toBe(wanted.title);
  // A forge may add to the body, for example to link the issue.
  expect(body, "the body reaches the forge").toContain(wanted.body);
}

/** Checks that pull requests that cannot be opened are refused. */
export async function checkRefusedPullRequests({
  forge,
  world,
}: WriteSubject): Promise<void> {
  const wanted = await newPullRequest(world);
  await expectFails(forge.openPullRequest(wanted), "NotFound");
  await world.pushBranch(wanted.branch);
  await forge.openPullRequest(wanted);
  await expectFails(forge.openPullRequest(wanted), "Conflict");

  const branch = "fleetwright/orphan";
  await world.pushBranch(branch);
  const orphan = { ...wanted, issue: missingIssue(world), branch };
  await expectFails(forge.openPullRequest(orphan), "NotFound");
}

/** Checks that each status becomes a comment on its issue. */
export async function checkStatuses({
  forge,
  world,
}: WriteSubject): Promise<void> {
  const missing = missingIssue(world);
  await expectFails(forge.postStatus(missing, { kind: "started" }), "NotFound");

  const wanted = await newPullRequest(world);
  await world.pushBranch(wanted.branch);
  const pullRequest = await forge.openPullRequest(wanted);
  const reason = "the build broke";
  const statuses: readonly Status[] = [
    { kind: "started" },
    { kind: "pull_request_opened", pullRequest },
    { kind: "failed", reason },
  ];
  for (const status of statuses) {
    await forge.postStatus(wanted.issue, status);
  }
  const comments = await world.comments(wanted.issue);
  expect(comments, "one comment per status").toHaveLength(statuses.length);
  const [, opened, failed] = comments;
  const reference = `#${String(pullRequest.number)}`;
  expect(opened, "names the pull request").toContain(reference);
  expect(failed, "gives the reason").toContain(reason);
}

/** Checks `openPullRequest` and `postStatus`. `make` gives a new subject. */
export function forgeWriteSuite(
  make: () => WriteSubject | Promise<WriteSubject>,
): void {
  describe("forge writes", () => {
    it("opens a pull request linked to its issue", async () => {
      await checkPullRequest(await make());
    });

    it("refuses a missing branch or issue, and a second pull request", async () => {
      await checkRefusedPullRequests(await make());
    });

    it("comments on an issue once for each status", async () => {
      await checkStatuses(await make());
    });
  });
}
