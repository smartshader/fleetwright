// See docs/architecture/02-domain.md, "Limits in the MVP".
import { z } from "zod";
import { parse, positiveUint32 } from "./parse.ts";

const count = "must be a whole number from 0 to 4294967295";
const limitsSchema = z
  .object(
    {
      /** Runs allowed per task before it fails. */
      maxAttempts: positiveUint32,
      /** Times review feedback may re-queue a task. */
      maxReviewRounds: z.uint32(count),
      /** Tasks that may be claimed, running or awaiting review at once. */
      maxActiveTasks: positiveUint32,
    },
    "must be an object",
  )
  .readonly()
  .brand<"Limits">();

/** Limits that bound retries, review rounds and concurrency. */
export type Limits = z.output<typeof limitsSchema>;

/** Validates a set of limits. */
export function toLimits(input: unknown): Limits {
  return parse(limitsSchema, input, "limits");
}
