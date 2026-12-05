import { describe, expect, it } from "vitest";
import { PortError } from "./error.ts";
import { toPullRequestNumber } from "./forge.ts";

describe("pull request numbers", () => {
  it("accepts a whole number greater than zero", () => {
    expect(toPullRequestNumber(5)).toBe(5);
  });

  it.each([0, -1, 1.5, "5"])("refuses %j", (input) => {
    expect(() => toPullRequestNumber(input)).toThrow(PortError);
  });
});
