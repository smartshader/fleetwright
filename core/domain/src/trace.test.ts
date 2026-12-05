import { describe, expect, it } from "vitest";
import {
  DomainError,
  firstSeq,
  nextSeq,
  toModelName,
  toRunId,
  toSeq,
  toTimestamp,
  TraceEvent,
  traceSchemaVersion,
  type TraceBody,
  type TraceKind,
} from "./index.ts";

const envelope = {
  runId: toRunId("0190b3c4-7d2e-7a10-8f3b-2c9d4e5f6a7b"),
  seq: firstSeq,
  at: toTimestamp(1_000),
};

const bodies: { [K in TraceKind]: Extract<TraceBody, { kind: K }> } = {
  "run.started": {
    kind: "run.started",
    payload: {
      agent: "claude-code",
      model: toModelName("opus"),
      sandbox: "ci",
    },
  },
  "agent.message": { kind: "agent.message", payload: { text: "hello" } },
  "agent.tool_call": {
    kind: "agent.tool_call",
    payload: { tool: "bash", inputSummary: "ls" },
  },
  "agent.tool_result": {
    kind: "agent.tool_result",
    payload: { tool: "bash", outcome: "success", outputSummary: "src" },
  },
  "file.edited": {
    kind: "file.edited",
    payload: { path: "src/index.ts", linesAdded: 3, linesRemoved: 0 },
  },
  "command.ran": {
    kind: "command.ran",
    payload: { command: "just check", exitCode: -1, duration: 2_000 },
  },
  "test.result": {
    kind: "test.result",
    payload: { passed: 10, failed: 0, skipped: 1 },
  },
  "usage.reported": {
    kind: "usage.reported",
    payload: { inputTokens: 100, outputTokens: 20, costUsdMicros: 5 },
  },
  "run.finished": {
    kind: "run.finished",
    payload: { outcome: "failed", reason: "tests failed" },
  },
};

const stored = (body: object) => ({ schema: 1, ...envelope, ...body });
const message = stored(bodies["agent.message"]);

function ran(changes: object) {
  const { payload } = bodies["command.ran"];
  return stored({ kind: "command.ran", payload: { ...payload, ...changes } });
}

function rejects(input: unknown, field: string, reason: RegExp): void {
  const detail = {
    kind: "InvalidValue",
    field,
    reason: expect.stringMatching(reason) as unknown,
  };
  expect(() => TraceEvent.restore(input)).toThrow(
    expect.objectContaining({ name: "DomainError", detail }),
  );
}

function roundTrip(body: object): void {
  const json = JSON.stringify(stored(body));
  const event = TraceEvent.restore(JSON.parse(json));
  expect(event.toStored()).toStrictEqual(JSON.parse(json));
  expect(event.body).toStrictEqual(body);
}

describe("TraceEvent", () => {
  it.each(Object.values(bodies))("round-trips $kind", (body) => {
    const event = TraceEvent.create({ ...envelope, ...body });
    expect(event.kind).toBe(body.kind);
    expect(event.toStored()).toStrictEqual(stored(body));
    roundTrip(body);
  });

  it.each([
    { outcome: "succeeded" },
    { outcome: "timed_out", reason: "sandbox timeout" },
  ])("round-trips a run that $outcome", (payload) => {
    roundTrip({ kind: "run.finished", payload });
  });

  it("is created in the current schema version", () => {
    const event = TraceEvent.create({ ...envelope, ...bodies["test.result"] });
    expect(event.schema).toBe(traceSchemaVersion);
    expect([event.runId, event.seq, event.at]).toEqual(Object.values(envelope));
  });

  it("cannot be changed through what it hands out", () => {
    const event = TraceEvent.restore(message);
    expect(Object.isFrozen(event.body)).toBe(true);
    expect(Object.isFrozen(event.toStored().payload)).toBe(true);
  });

  it("reads a missing exit code or cost as null", () => {
    for (const [kind, key] of [
      ["command.ran", "exitCode"],
      ["usage.reported", "costUsdMicros"],
    ] as const) {
      const payload = { ...bodies[kind].payload, [key]: undefined };
      const event = TraceEvent.restore(stored({ kind, payload }));
      expect(event.body.payload).toHaveProperty(key, null);
    }
  });

  it("ignores fields added later", () => {
    const payload = { text: "hello", tone: "new" };
    const added = { ...message, source: "new", payload };
    expect(TraceEvent.restore(added).toStored()).toStrictEqual(message);
  });

  it("refuses an unknown schema version", () => {
    for (const schema of [0, 2, "1", undefined]) {
      rejects({ ...message, schema }, "traceEvent.schema", /schema version/);
    }
  });

  it("refuses a zero seq and any other that is not a position", () => {
    for (const seq of [0, -1, 1.5, 2 ** 53, "1"]) {
      rejects({ ...message, seq }, "traceEvent.seq", /greater than zero/);
    }
  });

  it.each([
    [{ runId: "3" }, "runId", /UUID/],
    [{ at: 1.5 }, "at", /milliseconds/],
    [{ kind: "agent.thought" }, "kind", /trace event kind/],
    [{ payload: null }, "payload", /object/],
    [{ payload: {} }, "payload.text", /string/],
  ])("refuses %o", (changes, field, reason) => {
    rejects({ ...message, ...changes }, `traceEvent.${field}`, reason);
  });

  it.each([
    ["run.started", { model: " " }, "model", /non-empty/],
    ["agent.tool_result", { outcome: "maybe" }, "outcome", /tool outcome/],
    ["file.edited", { linesAdded: -1 }, "linesAdded", /zero or greater/],
    ["command.ran", { exitCode: 2 ** 31 }, "exitCode", /32 bit/],
    ["test.result", { passed: 1.5 }, "passed", /whole number/],
    ["usage.reported", { inputTokens: "1" }, "inputTokens", /whole number/],
    ["run.finished", { reason: undefined }, "reason", /string/],
    ["run.finished", { outcome: "lost" }, "outcome", /run outcome/],
  ] as const)("refuses a bad %s payload %o", (kind, changes, key, reason) => {
    const payload = { ...bodies[kind].payload, ...changes };
    rejects(stored({ kind, payload }), `traceEvent.payload.${key}`, reason);
  });
});

describe("a command duration", () => {
  const create = (duration: number) =>
    TraceEvent.create({
      ...envelope,
      kind: "command.ran",
      payload: { command: "x", exitCode: null, duration },
    });

  it.each([
    [1_999.999, 1_999],
    [0.000_001, 0],
    [0, 0],
    [1_500, 1_500],
  ])("of %d is written as %d", (duration, written) => {
    expect(create(duration).body.payload).toHaveProperty("duration", written);
  });

  it("that is negative or not a countable number is refused", () => {
    for (const bad of [-0.5, -1, Number.NaN, Infinity, 2 ** 53]) {
      expect(() => create(bad)).toThrow(DomainError);
    }
  });

  it("is read only as whole milliseconds", () => {
    for (const duration of [1.5, -1, "1500", { secs: 1, nanos: 0 }]) {
      rejects(ran({ duration }), "traceEvent.payload.duration", /whole/);
    }
  });
});

describe("a sequence number", () => {
  it("starts at one and has no gaps", () => {
    expect(firstSeq).toBe(1);
    expect(nextSeq(firstSeq)).toBe(toSeq(2));
  });

  it("does not run past the largest exact number", () => {
    const last = toSeq(Number.MAX_SAFE_INTEGER);
    expect(() => nextSeq(last)).toThrow(DomainError);
  });
});
