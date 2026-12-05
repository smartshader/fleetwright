// See docs/architecture/07-trace-events.md.
import { z } from "zod";
import { parse } from "./parse.ts";
import type { RunId, Timestamp } from "./values.ts";
import { modelNameSchema, runIdSchema, timestampSchema } from "./values.ts";

/** The trace event schema version this package reads and writes. */
export const traceSchemaVersion = 1;

const position = "must be a whole number greater than zero";
const seqSchema = z.int(position).positive(position).brand<"Seq">();
/** The position of an event in its run, starting at 1, with no gaps. */
export type Seq = z.output<typeof seqSchema>;

/** Validates a sequence number. */
export function toSeq(input: unknown): Seq {
  return parse(seqSchema, input, "seq");
}

/** The sequence number of the first event of a run. */
export const firstSeq: Seq = toSeq(1);

/** The sequence number of the event after `seq`. */
export function nextSeq(seq: Seq): Seq {
  return toSeq(seq + 1);
}

const text = z.string("must be a string");
const whole = "must be a whole number, zero or greater";
const count = z.int(whole).nonnegative(whole);
const object = "must be an object";

function event<K extends string, P extends z.ZodType>(kind: K, payload: P) {
  return z.object({ kind: z.literal(kind), payload }).readonly();
}

function fields<S extends z.ZodRawShape>(shape: S) {
  return z.object(shape, object).readonly();
}

const outcomeSchema = z.discriminatedUnion(
  "outcome",
  [
    fields({ outcome: z.literal("succeeded") }),
    fields({ outcome: z.literal("failed"), reason: text }),
    fields({ outcome: z.literal("timed_out"), reason: text }),
  ],
  { error: "must be a run outcome" },
);

// Payload and envelope names are the stored ones of schema version 1, which
// may not be renamed.
const bodySchema = z.discriminatedUnion(
  "kind",
  [
    event(
      "run.started",
      fields({ agent: text, model: modelNameSchema, sandbox: text }),
    ),
    // Also holds agent output the parser does not recognise.
    event("agent.message", fields({ text })),
    event("agent.tool_call", fields({ tool: text, input_summary: text })),
    event(
      "agent.tool_result",
      fields({
        tool: text,
        outcome: z.enum(["success", "failure"], "must be a tool outcome"),
        output_summary: text,
      }),
    ),
    event(
      "file.edited",
      // The path is relative to the repository root.
      fields({ path: text, lines_added: count, lines_removed: count }),
    ),
    event(
      "command.ran",
      fields({
        command: text,
        // Null if the process did not exit normally.
        exit_code: z
          .int32("must be a 32 bit whole number or null")
          .nullable()
          .default(null),
        // Milliseconds.
        duration: count,
      }),
    ),
    event(
      "test.result",
      fields({ passed: count, failed: count, skipped: count }),
    ),
    event(
      "usage.reported",
      fields({
        input_tokens: count,
        output_tokens: count,
        // Millionths of a US dollar, or null if the agent reports no cost.
        cost_usd_micros: count.nullable().default(null),
      }),
    ),
    event("run.finished", outcomeSchema),
  ],
  { error: "must be a trace event kind" },
);

/** The kind of a trace event and the fields that belong to it. */
export type TraceBody = z.output<typeof bodySchema>;

/** The kind of a trace event, as named in the schema. */
export type TraceKind = TraceBody["kind"];

const envelopeSchema = z.object(
  {
    schema: z.literal(traceSchemaVersion, "is not a known schema version"),
    run_id: runIdSchema,
    seq: seqSchema,
    at: timestampSchema,
  },
  object,
);
type Envelope = Readonly<z.output<typeof envelopeSchema>>;

/** Every field of a trace event, as it is stored. */
export type StoredTraceEvent = Envelope & TraceBody;

/** The fields needed to create a trace event. */
export type NewTraceEvent = Readonly<{
  /** The run the event belongs to. */
  runId: RunId;
  /** Position in the run. */
  seq: Seq;
  /** When it happened. */
  at: Timestamp;
}> &
  TraceBody;

// A finer duration is cut off, because refusing it would lose the whole event.
// Negative ones are left for validation to refuse.
function wholeMillis(duration: number): number {
  return duration > 0 ? Math.trunc(duration) : duration;
}

/** One event in a run's trace: the envelope, a kind and its payload. */
export class TraceEvent {
  private readonly envelope: Envelope;
  private readonly content: TraceBody;

  private constructor(envelope: Envelope, content: TraceBody) {
    this.envelope = envelope;
    this.content = content;
  }

  /**
   * Creates an event in the current schema version. A command's duration is cut
   * to whole milliseconds.
   */
  static create(fields: NewTraceEvent): TraceEvent {
    const { runId, seq, at, kind } = fields;
    const payload =
      fields.kind === "command.ran"
        ? { ...fields.payload, duration: wholeMillis(fields.payload.duration) }
        : fields.payload;
    return TraceEvent.restore({
      schema: traceSchemaVersion,
      run_id: runId,
      seq,
      at,
      kind,
      payload,
    });
  }

  /** Rebuilds a stored event. */
  static restore(input: unknown): TraceEvent {
    return new TraceEvent(
      parse(envelopeSchema, input, "traceEvent"),
      parse(bodySchema, input, "traceEvent"),
    );
  }

  /** Schema version. */
  get schema(): typeof traceSchemaVersion {
    return this.envelope.schema;
  }

  /** The run the event belongs to. */
  get runId(): RunId {
    return this.envelope.run_id;
  }

  /** Position in the run. */
  get seq(): Seq {
    return this.envelope.seq;
  }

  /** When it happened. */
  get at(): Timestamp {
    return this.envelope.at;
  }

  /** The event's kind. */
  get kind(): TraceKind {
    return this.content.kind;
  }

  /** The kind with its payload, so that checking one narrows the other. */
  get body(): TraceBody {
    return this.content;
  }

  /** The plain data to store. */
  toStored(): StoredTraceEvent {
    return { ...this.envelope, ...this.content };
  }
}
