import {
  agentSuite,
  checkInvocation,
  checkMessage,
  checkUnknownOutput,
  InMemoryAgent,
  type AgentSubject,
} from "@fleetwright/app/conformance";
import type { AgentPort } from "@fleetwright/app";
import { describe, expect, it } from "vitest";

const newSubject = (): AgentSubject => {
  const agent = new InMemoryAgent();
  return { agent, output: agent };
};

agentSuite(newSubject);

function broken(change: (agent: InMemoryAgent) => Partial<AgentPort>) {
  const agent = new InMemoryAgent();
  const port: AgentPort = {
    invocation: (task, feedback) => agent.invocation(task, feedback),
    parseEvent: (raw) => agent.parseEvent(raw),
    ...change(agent),
  };
  return { agent: port, output: agent };
}

describe("the agent suite", () => {
  it("catches ignored feedback", () => {
    const subject = broken((agent) => ({
      invocation: (task) => agent.invocation(task, null),
    }));
    expect(() => {
      checkInvocation(subject);
    }).toThrow("carries the feedback");
  });

  it("catches a message that cannot be stored", () => {
    const subject = broken(() => ({
      parseEvent: () => [
        {
          kind: "usage.reported",
          payload: {
            input_tokens: -1,
            output_tokens: 0,
            cost_usd_micros: null,
          },
        },
      ],
    }));
    expect(() => {
      checkMessage(subject);
    }).toThrow("invalid traceEvent");
  });

  it("catches dropped output", () => {
    const subject = broken(() => ({ parseEvent: () => [] }));
    expect(() => {
      checkUnknownOutput(subject);
    }).toThrow("keeps the line");
  });
});

describe("the in-memory agent", () => {
  it("reads one line as every event it stands for", () => {
    const agent = new InMemoryAgent();
    const body = { kind: "agent.message", payload: { text: "twice" } } as const;
    expect(agent.parseEvent(agent.outputLine([body, body]))).toEqual([
      body,
      body,
    ]);
    expect(agent.parseEvent(agent.outputLine([]))).toEqual([]);
  });
});
