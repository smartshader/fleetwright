import { z } from "zod";
import { DomainError } from "./error.ts";

const count = "must be a whole number from 0 to 4294967295";
/** A count that fits in 32 bits. */
export const uint32 = z.uint32(count);

const positive = "must be a whole number from 1 to 4294967295";
/** A count that starts at one and fits in 32 bits. */
export const positiveUint32 = z.uint32(positive).min(1, positive);

/**
 * Validates `input`, naming the rejected field from `name` down. The reason is
 * the message the failed schema check was given.
 */
export function parse<S extends z.ZodType>(
  schema: S,
  input: unknown,
  name: string,
): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  throw new DomainError({
    kind: "InvalidValue",
    field: [name, ...(issue?.path ?? [])].join("."),
    reason: issue?.message ?? "is not valid",
  });
}
