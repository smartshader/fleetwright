import type { Task, TraceBody } from "@fleetwright/domain";
import type { AgentInvocation, AgentPort } from "../agent.ts";
import type { AgentOutput } from "./agent-suite.ts";

/**
 * An agent that is no real program, for tests. It is also its own
 * `AgentOutput`, and a test chooses what each line of output means.
 *
 * Unlike a real agent it is stateful: it remembers the lines it has made, and
 * only the instance that made a line reads it back as more than a message.
 */
export class InMemoryAgent implements AgentPort, AgentOutput {
  private readonly lines = new Map<string, readonly TraceBody[]>();

  /** Builds an invocation that names the issue and repeats any feedback. */
  invocation(task: Task, feedback: string | null): AgentInvocation {
    const request = `work on issue #${String(task.issue)}`;
    return {
      command: "agent",
      args: ["--model", task.model],
      model: task.model,
      prompt: feedback === null ? request : `${request}\n${feedback}`,
      secretNames: ["AGENT_TOKEN"],
    };
  }

  /** Reads a line made by this agent, and keeps any other as a message. */
  parseEvent(raw: string): TraceBody[] {
    const known = this.lines.get(raw);
    if (known !== undefined) return [...known];
    return [{ kind: "agent.message", payload: { text: raw } }];
  }

  /** Makes a line of output that stands for `bodies`. */
  outputLine(bodies: readonly TraceBody[]): string {
    const line = `line ${String(this.lines.size + 1)}`;
    this.lines.set(line, bodies);
    return line;
  }

  /** Makes a line in which the agent says `text`. */
  messageLine(text: string): string {
    return this.outputLine([{ kind: "agent.message", payload: { text } }]);
  }
}
