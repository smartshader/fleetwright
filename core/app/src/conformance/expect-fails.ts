import { expect } from "vitest";
import { PortError, type PortErrorKind } from "../error.ts";

/** Checks that a port call rejects with a `PortError` of `kind`. */
export async function expectFails(
  result: Promise<unknown>,
  kind: PortErrorKind,
): Promise<void> {
  await expect(result).rejects.toBeInstanceOf(PortError);
  await expect(result).rejects.toMatchObject({ kind });
}
