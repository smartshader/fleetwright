// See docs/architecture/02-domain.md, "Task".
import { z } from "zod";
import { DomainError } from "./error.ts";
import type { Limits } from "./limits.ts";
import { parse, uint32 } from "./parse.ts";
import type { Attempt } from "./run.ts";
import type { IssueNumber, ModelName, Repository, TaskId } from "./values.ts";
import {
  issueNumberSchema,
  modelNameSchema,
  repositorySchema,
  taskIdSchema,
} from "./values.ts";

const workTypes = ["design", "implementation"] as const;

/** The kind of work an issue asks for: a design or code. */
export type WorkType = (typeof workTypes)[number];

const states = [
  "blocked",
  "queued",
  "claimed",
  "running",
  "awaiting_review",
  "requeued",
  "done",
  "failed",
] as const;

/** Where a task is in its life cycle. */
export type TaskState = (typeof states)[number];

/** A task transition, named in errors. */
export type TaskAction =
  | "unblock"
  | "claim"
  | "start"
  | "fail attempt"
  | "open review"
  | "receive feedback"
  | "finish";

/** Whether a task in `state` counts against `maxActiveTasks`. */
export function isActiveTaskState(state: TaskState): boolean {
  return (
    state === "claimed" || state === "running" || state === "awaiting_review"
  );
}

/** Whether no further transition is possible from `state`. */
export function isTerminalTaskState(state: TaskState): boolean {
  return state === "done" || state === "failed";
}

const taskSchema = z
  .object(
    {
      id: taskIdSchema,
      repo: repositorySchema,
      issue: issueNumberSchema,
      dependsOn: z
        .array(issueNumberSchema, "must be a list of issue numbers")
        .readonly(),
      workType: z.enum(workTypes, "must be a work type"),
      model: modelNameSchema,
      state: z.enum(states, "must be a task state"),
      reviewRounds: uint32,
    },
    "must be an object",
  )
  // No transition leads back to these states.
  .refine(
    ({ state, reviewRounds }) =>
      (state !== "blocked" && state !== "queued") || reviewRounds === 0,
    {
      path: ["reviewRounds"],
      error: "must be zero for a blocked or queued task",
    },
  );

/** Every field of a task, as it is stored. */
export type StoredTask = z.output<typeof taskSchema>;

/** The fields needed to create a task. The caller generates the identifier. */
export type NewTask = Readonly<Omit<StoredTask, "state" | "reviewRounds">>;

/**
 * A unit of work created from one forge issue. State changes only through the
 * transition methods.
 */
export class Task {
  private readonly stored: Readonly<StoredTask>;

  private constructor(stored: Readonly<StoredTask>) {
    this.stored = stored;
  }

  /**
   * Creates a task. It starts `blocked` if any issue it depends on is still
   * open, and `queued` otherwise.
   */
  static create(fields: NewTask, hasOpenDependencies: boolean): Task {
    const { id, repo, issue, dependsOn, workType, model } = fields;
    return new Task({
      id,
      repo,
      issue,
      dependsOn: Object.freeze([...dependsOn]),
      workType,
      model,
      state: hasOpenDependencies ? "blocked" : "queued",
      reviewRounds: 0,
    });
  }

  /** Rebuilds a stored task. */
  static restore(input: unknown): Task {
    return new Task(parse(taskSchema, input, "task"));
  }

  /** Task identifier. */
  get id(): TaskId {
    return this.stored.id;
  }

  /** The repository the issue belongs to. */
  get repo(): Repository {
    return this.stored.repo;
  }

  /** The issue number on the forge. */
  get issue(): IssueNumber {
    return this.stored.issue;
  }

  /** The issues that must be finished before this task may start. */
  get dependsOn(): readonly IssueNumber[] {
    return this.stored.dependsOn;
  }

  /** Design or implementation. */
  get workType(): WorkType {
    return this.stored.workType;
  }

  /** The model the agent must use. */
  get model(): ModelName {
    return this.stored.model;
  }

  /** The current state. */
  get state(): TaskState {
    return this.stored.state;
  }

  /** How many times review feedback has re-queued the task. */
  get reviewRounds(): number {
    return this.stored.reviewRounds;
  }

  /** `blocked -> queued`: the last issue it depends on is closed. */
  unblock(): Task {
    return this.transition("unblock", ["blocked"], "queued");
  }

  /** `queued | requeued -> claimed`: the scheduler claims the task. */
  claim(): Task {
    return this.transition("claim", ["queued", "requeued"], "claimed");
  }

  /** `claimed -> running`: the sandbox reports the run started. */
  start(): Task {
    return this.transition("start", ["claimed"], "running");
  }

  /**
   * `claimed | running -> requeued | failed`: the run numbered `attempt` could
   * not be started, failed or timed out. The task is re-queued if `attempt` is
   * below `maxAttempts`, and fails otherwise.
   */
  failAttempt(attempt: Attempt, limits: Limits): Task {
    const to = attempt < limits.maxAttempts ? "requeued" : "failed";
    return this.transition("fail attempt", ["claimed", "running"], to);
  }

  /** `running -> awaiting_review`: the run succeeded with a pull request. */
  openReview(): Task {
    return this.transition("open review", ["running"], "awaiting_review");
  }

  /**
   * `awaiting_review -> requeued | failed`: a check failed or a reviewer
   * commented. The task is re-queued and its review round count goes up if
   * rounds remain; it fails once `maxReviewRounds` is reached.
   */
  receiveFeedback(limits: Limits): Task {
    const remain = this.reviewRounds < limits.maxReviewRounds;
    return this.transition(
      "receive feedback",
      ["awaiting_review"],
      remain ? "requeued" : "failed",
      remain ? this.reviewRounds + 1 : this.reviewRounds,
    );
  }

  /** `awaiting_review -> done`: the pull request is merged or closed. */
  finish(): Task {
    return this.transition("finish", ["awaiting_review"], "done");
  }

  /** The plain data to store. */
  toStored(): StoredTask {
    return { ...this.stored };
  }

  private transition(
    action: TaskAction,
    allowedFrom: readonly TaskState[],
    to: TaskState,
    reviewRounds = this.reviewRounds,
  ): Task {
    const from = this.state;
    if (!allowedFrom.includes(from)) {
      throw new DomainError({
        kind: "InvalidTransition",
        subject: "task",
        from,
        action,
      });
    }
    return new Task({ ...this.stored, state: to, reviewRounds });
  }
}
