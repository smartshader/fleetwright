// The conformance suite for AgentPort.
import {
  firstSeq,
  Task,
  toIssueNumber,
  toModelName,
  toRepository,
  toRunId,
  toTaskId,
  toTimestamp,
  TraceEvent,
  type TraceBody,
} from "@fleetwright/domain";
import { describe, expect, it } from "vitest";
import type { AgentPort } from "../agent.ts";

/** Writes raw output as the agent under test would. */
export interface AgentOutput {
  /** One line in which the agent says `text`. */
  messageLine(text: string): string;
}

/** An agent under test, and its kind of output. */
export interface AgentSubject {
  /** The agent. */
  readonly agent: AgentPort;
  /** Its output. */
  readonly output: AgentOutput;
}

const id = "00000000-0000-7000-8000-000000000001";

function task(model: string): Task {
  const fields = {
    id: toTaskId(id),
    repo: toRepository({ owner: "owner", name: "repo" }),
    issue: toIssueNumber(7),
    dependsOn: [],
    workType: "implementation",
    model: toModelName(model),
  } as const;
  return Task.create(fields, false);
}

// Refuses a body that could not be stored as a trace event.
function checkStorable(body: TraceBody): void {
  const at = toTimestamp(0);
  TraceEvent.create({ runId: toRunId(id), seq: firstSeq, at, ...body });
}

/** Checks the invocation built for a task, with and without feedback. */
export function checkInvocation({ agent }: AgentSubject): void {
  const feedback = "the build broke on line 3";
  for (const model of ["first-model", "second-model"]) {
    const first = agent.invocation(task(model), null);
    expect(first.model, "uses the task's model").toBe(model);
    expect(first.command).not.toBe("");
    expect(first.secretNames).not.toContain("");
    expect(agent.invocation(task(model), null), "is pure").toEqual(first);
    expect(structuredClone(first), "is plain data").toStrictEqual(first);
    const again = agent.invocation(task(model), feedback);
    expect(again.prompt, "carries the feedback").toContain(feedback);
    expect(first.prompt).not.toContain(feedback);
  }
}

/** Checks that what the agent says becomes a message that can be stored. */
export function checkMessage({ agent, output }: AgentSubject): void {
  const line = output.messageLine("reading the issue");
  const bodies = agent.parseEvent(line);
  bodies.forEach(checkStorable);
  expect(bodies).toContainEqual({
    kind: "agent.message",
    payload: { text: "reading the issue" },
  });
  expect(agent.parseEvent(line), "is pure").toEqual(bodies);
}

/** Checks that output the agent plugin does not recognise is kept. */
export function checkUnknownOutput({ agent }: AgentSubject): void {
  const lines = [
    "not agent output",
    "{ cut off",
    "null",
    '{"type":"never-heard-of-it"}',
  ];
  for (const line of lines) {
    expect(agent.parseEvent(line), "keeps the line").toEqual([
      { kind: "agent.message", payload: { text: line } },
    ]);
  }
}

/** Checks an `AgentPort`. `make` gives a new subject. */
export function agentSuite(make: () => AgentSubject): void {
  describe("agent", () => {
    it("builds an invocation from the task and the feedback", () => {
      checkInvocation(make());
    });

    it("reads what the agent says", () => {
      checkMessage(make());
    });

    it("keeps output it does not recognise", () => {
      checkUnknownOutput(make());
    });
  });
}
