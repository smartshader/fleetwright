import { describe, expect, it } from "vitest";
import {
  DomainError,
  isTerminalRunState,
  nextAttempt,
  Run,
  toAttempt,
  toLimits,
  toRunId,
  toTaskId,
  type RunState,
} from "./index.ts";

const fields = {
  id: toRunId("0190b3c4-7d2e-7a10-8f3b-2c9d4e5f6a7b"),
  taskId: toTaskId("0190b3c4-7d2e-7a10-8f3b-000000000001"),
  attempt: toAttempt(1),
  feedback: "check `lint` failed",
};

const runIn: Record<RunState, () => Run> = {
  starting: () => Run.create(fields),
  running: () => Run.create(fields).start(),
  succeeded: () => Run.create(fields).start().succeed(),
  failed: () => Run.create(fields).fail(),
  timed_out: () => Run.create(fields).start().timeOut(),
};
const states = Object.keys(runIn) as RunState[];

describe("Run", () => {
  it("is created starting", () => {
    expect(Run.create(fields).toStored()).toEqual({
      ...fields,
      state: "starting",
    });
  });

  it.each([
    ["start", "start", { starting: "running" }],
    ["succeed", "succeed", { running: "succeeded" }],
    ["fail", "fail", { starting: "failed", running: "failed" }],
    ["timeOut", "time out", { running: "timed_out" }],
  ] as const)("%s moves only as allowed", (method, action, moves) => {
    const allowed: Partial<Record<RunState, RunState>> = moves;
    for (const from of states) {
      const run = runIn[from]();
      const to = allowed[from];
      if (to === undefined) {
        expect(() => run[method]()).toThrow(DomainError);
        expect(() => run[method]()).toThrow(
          expect.objectContaining({
            message: `run cannot ${action} while ${from}`,
            detail: { kind: "InvalidTransition", subject: "run", from, action },
          }),
        );
      } else {
        expect(run[method]().toStored()).toEqual({ ...fields, state: to });
      }
      expect(run.state).toBe(from);
    }
  });

  it("is terminal only once finished", () => {
    expect(states.filter(isTerminalRunState)).toEqual([
      "succeeded",
      "failed",
      "timed_out",
    ]);
  });
});

describe("Run.restore", () => {
  it.each(states)("rebuilds a %s run from its fields", (state) => {
    const run = runIn[state]();
    const restored = Run.restore(run.toStored());
    expect(restored).toEqual(run);
    expect(restored.id).toBe(fields.id);
    expect(restored.taskId).toBe(fields.taskId);
    expect(restored.attempt).toBe(1);
    expect(restored.feedback).toBe(fields.feedback);
    expect(restored.state).toBe(state);
  });

  it("rebuilds a run without feedback", () => {
    const stored = { ...fields, feedback: null, state: "timed_out" };
    expect(Run.restore(stored).feedback).toBeNull();
  });

  it.each([
    ["id", "seven"],
    ["taskId", "-1"],
    ["attempt", 0],
    ["feedback", undefined],
    ["state", "paused"],
  ])("rejects a bad %s", (field, bad) => {
    const stored = { ...fields, state: "running", [field]: bad };
    expect(() => Run.restore(stored)).toThrow(DomainError);
    expect(() => Run.restore(stored)).toThrow(`invalid run.${field}: must be`);
  });

  it("rejects what is not an object", () => {
    expect(() => Run.restore(null)).toThrow("invalid run: must be an object");
  });
});

describe("nextAttempt", () => {
  const limits = toLimits({
    maxAttempts: 2,
    maxReviewRounds: 0,
    maxActiveTasks: 1,
  });

  it("counts up to maxAttempts", () => {
    expect(nextAttempt(toAttempt(1), limits)).toBe(2);
  });

  it.each([2, 3])("refuses an attempt after %i of 2", (last) => {
    const next = () => nextAttempt(toAttempt(last), limits);
    expect(next).toThrow(DomainError);
    expect(next).toThrow(
      expect.objectContaining({
        message: "limit reached: maxAttempts",
        detail: { kind: "LimitReached", limit: "maxAttempts" },
      }),
    );
  });
});
