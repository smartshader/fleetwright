import { describe, expect, it } from "vitest";
import {
  DomainError,
  toAttempt,
  toIssueNumber,
  toLimits,
  toModelName,
  toRepository,
  toRunId,
  toTaskId,
  toTimestamp,
} from "./index.ts";

const uuid = "0190b3c4-7d2e-7a10-8f3b-2c9d4e5f6a7b";
const limits = { maxAttempts: 3, maxReviewRounds: 0, maxActiveTasks: 1 };
const repo = { owner: "smartshader", name: "fleetwright" };

function rejects(read: () => unknown, field: string, reason: RegExp): void {
  expect(read).toThrow(DomainError);
  expect(read).toThrow(
    expect.objectContaining({
      detail: {
        kind: "InvalidValue",
        field,
        reason: expect.stringMatching(reason) as unknown,
      },
    }),
  );
}

describe("identifiers", () => {
  it.each([
    ["taskId", toTaskId],
    ["runId", toRunId],
  ])("%s is a UUID string in lower case", (field, read) => {
    expect(read(uuid.toUpperCase())).toBe(uuid);
    for (const bad of ["", "seven", "-1", `${uuid} `, 7, null, undefined]) {
      rejects(() => read(bad), field, /UUID/);
    }
  });
});

describe("plain values", () => {
  it("takes a time in whole milliseconds, before the epoch too", () => {
    expect(toTimestamp(-1)).toBe(-1);
    for (const bad of [1.5, Number.NaN, Infinity, 2 ** 53, "1", null]) {
      rejects(() => toTimestamp(bad), "timestamp", /milliseconds/);
    }
  });

  it("rejects an issue number that is not a positive whole number", () => {
    expect(toIssueNumber(5)).toBe(5);
    for (const bad of [0, -1, 1.5, 2 ** 53, "5", null]) {
      rejects(() => toIssueNumber(bad), "issue", /greater than zero/);
    }
  });

  it("rejects a blank model name", () => {
    expect(toModelName("opus")).toBe("opus");
    for (const bad of ["", "  ", "\t\n", "\u0085　", 5, null]) {
      rejects(() => toModelName(bad), "model", /non-empty/);
    }
  });

  it("rejects an attempt that is not from 1 to the largest 32 bit one", () => {
    expect(toAttempt(4294967295)).toBe(4294967295);
    for (const bad of [0, -1, 1.5, 4294967296, "1", null]) {
      rejects(() => toAttempt(bad), "attempt", /from 1/);
    }
  });
});

describe("toRepository", () => {
  it("keeps its owner and name", () => {
    expect(toRepository(repo)).toEqual(repo);
    expect(Object.isFrozen(toRepository(repo))).toBe(true);
  });

  it.each(["owner", "name"])("rejects a bad %s", (part) => {
    for (const bad of ["", "a/b", "x y", "x\u0085", "x\u00a0", 1, undefined]) {
      const read = () => toRepository({ ...repo, [part]: bad });
      rejects(read, `repo.${part}`, /segment/);
    }
  });

  it("rejects what is not an object, as limits do", () => {
    rejects(() => toRepository("a/b"), "repo", /object/);
    rejects(() => toLimits(null), "limits", /object/);
  });
});

describe("toLimits", () => {
  it("allows no review rounds", () => {
    expect(toLimits(limits)).toEqual(limits);
    expect(Object.isFrozen(toLimits(limits))).toBe(true);
  });

  it.each([
    ["maxAttempts", [0, -1, 1.5, 4294967296, "1", undefined]],
    ["maxReviewRounds", [-1, 1.5, 4294967296, "1", undefined]],
    ["maxActiveTasks", [0, -1, 1.5, 4294967296, "1", undefined]],
  ])("rejects a bad %s", (limit, values) => {
    for (const bad of values) {
      const read = () => toLimits({ ...limits, [limit]: bad });
      rejects(read, `limits.${limit}`, /whole number/);
    }
  });
});
