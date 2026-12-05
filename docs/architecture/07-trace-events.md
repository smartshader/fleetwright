# Trace events

Every run produces an ordered stream of events. They are stored from the first
run, because later cost views, scorecards and tuning advice are built on them.

## Envelope

| Field | Meaning |
|---|---|
| `schema` | Schema version. Currently `1`. |
| `run_id` | The run the event belongs to |
| `seq` | Position in the run, starting at 1, with no gaps |
| `at` | When it happened |
| `kind` | One of the kinds below |
| `payload` | Fields for that kind |

## Kinds

| Kind | Payload |
|---|---|
| `run.started` | Agent name, model, sandbox name |
| `agent.message` | Text the agent wrote |
| `agent.tool_call` | Tool name, a summary of the input |
| `agent.tool_result` | Tool name, success or failure, a summary of the output |
| `file.edited` | Path, lines added, lines removed |
| `command.ran` | Command, exit code, duration in whole milliseconds |
| `test.result` | Passed, failed and skipped counts |
| `usage.reported` | Input tokens, output tokens, and cost if the agent reports it |
| `run.finished` | Outcome, and a reason on failure |

## Rules

1. **Additive only.** New kinds and new optional payload fields may be added.
   Nothing is renamed or removed within a schema version.
2. **Unknown input is kept, not dropped.** Agent output the parser does not
   recognise is stored as `agent.message` so nothing is lost.
3. **Agent-neutral.** Each agent plugin maps its own output to these kinds. No
   kind is specific to one agent.
4. **Summaries, not dumps.** Tool inputs and outputs are truncated to a fixed
   size. Secrets are redacted before storage.
5. **Changing the envelope or bumping `schema`** needs a decision record.

## Streaming to the browser

The API serves a run's events over server-sent events in the AI SDK stream
format, using the `ai` package's helpers, with each trace event as a custom
data part. The web app only renders them.
