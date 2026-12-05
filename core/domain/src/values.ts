// Identifiers and plain values. The domain never generates identifiers or reads
// the clock: every value here is passed in by the caller.
import { z } from "zod";
import { parse } from "./parse.ts";

const uuid = "must be a UUID";
const millis = "must be a whole number of milliseconds";
const positive = "must be a whole number greater than zero";
const text = "must be a non-empty string";
const segment = "must be a non-empty segment without slashes or whitespace";

// Lower case, so that one identifier has one spelling.
const id = z.uuid(uuid).toLowerCase();

/** The schema of a task identifier. */
export const taskIdSchema = id.brand<"TaskId">();
/** Identifies a task. */
export type TaskId = z.output<typeof taskIdSchema>;

/** The schema of a run identifier. */
export const runIdSchema = id.brand<"RunId">();
/** Identifies a run. */
export type RunId = z.output<typeof runIdSchema>;

/** The schema of a time. */
export const timestampSchema = z.int(millis).brand<"Timestamp">();
/** A point in time, in milliseconds since the Unix epoch. */
export type Timestamp = z.output<typeof timestampSchema>;

/** The schema of an issue number. */
export const issueNumberSchema = z
  .int(positive)
  .positive(positive)
  .brand<"IssueNumber">();
/** An issue number on the forge. Never zero. */
export type IssueNumber = z.output<typeof issueNumberSchema>;

/** The schema of a model name. */
export const modelNameSchema = z
  .string(text)
  .regex(/\P{White_Space}/u, text)
  .brand<"ModelName">();
/** The model an agent must use, taken from the issue. */
export type ModelName = z.output<typeof modelNameSchema>;

/** Validates a task identifier generated outside the domain. */
export function toTaskId(input: unknown): TaskId {
  return parse(taskIdSchema, input, "taskId");
}

/** Validates a run identifier generated outside the domain. */
export function toRunId(input: unknown): RunId {
  return parse(runIdSchema, input, "runId");
}

/** Validates a time supplied by the caller. */
export function toTimestamp(input: unknown): Timestamp {
  return parse(timestampSchema, input, "timestamp");
}

/** Validates an issue number. */
export function toIssueNumber(input: unknown): IssueNumber {
  return parse(issueNumberSchema, input, "issue");
}

/** Validates a model name, which may not be blank. */
export function toModelName(input: unknown): ModelName {
  return parse(modelNameSchema, input, "model");
}

const pathSegment = z.string(segment).regex(/^[^/\p{White_Space}]+$/u, segment);
/** The schema of a repository reference. */
export const repositorySchema = z
  .object({ owner: pathSegment, name: pathSegment }, "must be an object")
  .readonly()
  .brand<"Repository">();
/** A repository on the forge, as owner and name. */
export type Repository = z.output<typeof repositorySchema>;

/** Validates a repository reference. */
export function toRepository(input: unknown): Repository {
  return parse(repositorySchema, input, "repo");
}
