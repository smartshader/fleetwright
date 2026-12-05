import { describe, expect, it } from "vitest";
import {
  DomainError,
  isActiveTaskState,
  isTerminalTaskState,
  Task,
  toAttempt,
  toIssueNumber,
  toLimits,
  toModelName,
  toRepository,
  toTaskId,
  type TaskState,
} from "./index.ts";

const fields = {
  id: toTaskId("0190b3c4-7d2e-7a10-8f3b-2c9d4e5f6a7b"),
  repo: toRepository({ owner: "smartshader", name: "fleetwright" }),
  issue: toIssueNumber(5),
  dependsOn: [toIssueNumber(4)],
  workType: "implementation",
  model: toModelName("opus"),
} as const;

function limits(maxAttempts: number, maxReviewRounds: number) {
  return toLimits({ maxAttempts, maxReviewRounds, maxActiveTasks: 1 });
}

const queued = () => Task.create(fields, false);
const claimed = () => queued().claim();
const awaitingReview = () => claimed().start().openReview();

const taskIn: Record<TaskState, () => Task> = {
  blocked: () => Task.create(fields, true),
  queued,
  claimed,
  running: () => claimed().start(),
  awaiting_review: awaitingReview,
  requeued: () => claimed().failAttempt(toAttempt(1), limits(2, 1)),
  done: () => awaitingReview().finish(),
  failed: () => claimed().failAttempt(toAttempt(1), limits(1, 1)),
};
const states = Object.keys(taskIn) as TaskState[];

describe("Task.create", () => {
  it.each([
    [true, "blocked"],
    [false, "queued"],
  ])("with open dependencies %s starts %s", (open, state) => {
    expect(Task.create(fields, open).toStored()).toEqual({
      ...fields,
      state,
      reviewRounds: 0,
    });
  });

  it("keeps its own frozen copy of the dependencies", () => {
    const dependsOn = [toIssueNumber(4)];
    const task = Task.create({ ...fields, dependsOn }, true);
    dependsOn.push(toIssueNumber(3));
    expect(task.dependsOn).toEqual([4]);
    expect(Object.isFrozen(task.dependsOn)).toBe(true);
  });
});

describe("Task transitions", () => {
  it.each([
    ["unblock", "unblock", (t: Task) => t.unblock(), { blocked: "queued" }],
    [
      "claim",
      "claim",
      (t: Task) => t.claim(),
      { queued: "claimed", requeued: "claimed" },
    ],
    ["start", "start", (t: Task) => t.start(), { claimed: "running" }],
    [
      "failAttempt with retries left",
      "fail attempt",
      (t: Task) => t.failAttempt(toAttempt(2), limits(3, 1)),
      { claimed: "requeued", running: "requeued" },
    ],
    [
      "failAttempt on the last attempt",
      "fail attempt",
      (t: Task) => t.failAttempt(toAttempt(3), limits(3, 1)),
      { claimed: "failed", running: "failed" },
    ],
    [
      "openReview",
      "open review",
      (t: Task) => t.openReview(),
      { running: "awaiting_review" },
    ],
    [
      "receiveFeedback",
      "receive feedback",
      (t: Task) => t.receiveFeedback(limits(1, 1)),
      { awaiting_review: "requeued" },
    ],
    ["finish", "finish", (t: Task) => t.finish(), { awaiting_review: "done" }],
  ] as const)("%s moves only as allowed", (_name, action, apply, moves) => {
    const allowed: Partial<Record<TaskState, TaskState>> = moves;
    for (const from of states) {
      const task = taskIn[from]();
      const to = allowed[from];
      if (to === undefined) {
        expect(() => apply(task)).toThrow(DomainError);
        expect(() => apply(task)).toThrow(
          expect.objectContaining({
            message: `task cannot ${action} while ${from}`,
            detail: {
              kind: "InvalidTransition",
              subject: "task",
              from,
              action,
            },
          }),
        );
      } else {
        expect(apply(task).state).toBe(to);
      }
      expect(task).toEqual(taskIn[from]());
    }
  });

  it("counts review rounds up to the cap, then fails", () => {
    const cap = limits(1, 2);
    let task = awaitingReview();
    for (const round of [1, 2]) {
      task = task.receiveFeedback(cap);
      expect([task.state, task.reviewRounds]).toEqual(["requeued", round]);
      task = task.claim().start().openReview();
      expect(task.reviewRounds).toBe(round);
    }
    task = task.receiveFeedback(cap);
    expect([task.state, task.reviewRounds]).toEqual(["failed", 2]);
  });

  it("fails on the first feedback when no rounds are allowed", () => {
    const task = awaitingReview().receiveFeedback(limits(1, 0));
    expect([task.state, task.reviewRounds]).toEqual(["failed", 0]);
  });
});

describe("task states", () => {
  it("are active while claimed, running or awaiting review", () => {
    expect(states.filter(isActiveTaskState)).toEqual([
      "claimed",
      "running",
      "awaiting_review",
    ]);
  });

  it("are terminal once done or failed", () => {
    expect(states.filter(isTerminalTaskState)).toEqual(["done", "failed"]);
  });
});

describe("Task.restore", () => {
  it.each(states)("rebuilds a %s task from its fields", (state) => {
    const task = taskIn[state]();
    const restored = Task.restore(task.toStored());
    expect(restored).toEqual(task);
    expect(restored.id).toBe(fields.id);
    expect(restored.repo).toEqual(fields.repo);
    expect(restored.issue).toBe(5);
    expect(restored.dependsOn).toEqual([4]);
    expect(restored.workType).toBe("implementation");
    expect(restored.model).toBe("opus");
    expect(restored.state).toBe(state);
    expect(restored.reviewRounds).toBe(0);
    expect(Object.isFrozen(restored.dependsOn)).toBe(true);
  });

  it.each(states.filter((s) => s !== "blocked" && s !== "queued"))(
    "rebuilds a reviewed %s task",
    (state) => {
      const stored = { ...fields, state, reviewRounds: 2 };
      expect(Task.restore(stored).toStored()).toEqual(stored);
    },
  );

  it.each(["blocked", "queued"])("rejects review rounds while %s", (state) => {
    const restore = () => Task.restore({ ...fields, state, reviewRounds: 1 });
    expect(restore).toThrow(DomainError);
    expect(restore).toThrow(
      "invalid task.reviewRounds: must be zero for a blocked or queued task",
    );
  });

  it.each([
    ["id", "seven", "id"],
    ["repo", { owner: "a/b", name: "fleetwright" }, "repo.owner"],
    ["issue", 0, "issue"],
    ["dependsOn", undefined, "dependsOn"],
    ["dependsOn", [4, 0], "dependsOn.1"],
    ["workType", "research", "workType"],
    ["model", "  ", "model"],
    ["state", "paused", "state"],
    ["reviewRounds", -1, "reviewRounds"],
    ["reviewRounds", 1.5, "reviewRounds"],
    ["reviewRounds", 4294967296, "reviewRounds"],
  ])("rejects a bad %s: %j", (key, bad, field) => {
    const stored = { ...fields, state: "claimed", reviewRounds: 0, [key]: bad };
    expect(() => Task.restore(stored)).toThrow(DomainError);
    expect(() => Task.restore(stored)).toThrow(
      `invalid task.${field}: must be`,
    );
  });

  it("rejects what is not an object", () => {
    expect(() => Task.restore(null)).toThrow("invalid task: must be an object");
  });
});
