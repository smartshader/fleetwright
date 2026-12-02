//! Trace event types. See `docs/architecture/07-trace-events.md`.

use std::num::NonZeroU64;
use std::time::Duration;

use crate::error::DomainError;
use crate::ids::{ModelName, RunId, Timestamp};

/// The trace event schema version.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct SchemaVersion(u16);

impl SchemaVersion {
    /// The schema version this crate produces.
    pub const CURRENT: Self = Self(1);

    /// The version number.
    #[must_use]
    pub const fn get(self) -> u16 {
        self.0
    }
}

/// The position of an event in its run, starting at 1, with no gaps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Seq(NonZeroU64);

impl Seq {
    /// The first event of a run.
    pub const FIRST: Self = Self(NonZeroU64::MIN);

    /// Validates a sequence number.
    ///
    /// # Errors
    ///
    /// [`DomainError::InvalidValue`] if `value` is zero.
    pub const fn new(value: u64) -> Result<Self, DomainError> {
        match NonZeroU64::new(value) {
            Some(number) => Ok(Self(number)),
            None => Err(DomainError::InvalidValue {
                field: "seq",
                reason: "must be greater than zero",
            }),
        }
    }

    /// The sequence number.
    #[must_use]
    pub const fn get(self) -> u64 {
        self.0.get()
    }

    /// The sequence number of the following event.
    ///
    /// # Errors
    ///
    /// [`DomainError::InvalidValue`] if the sequence would overflow.
    pub const fn next(self) -> Result<Self, DomainError> {
        match self.0.checked_add(1) {
            Some(number) => Ok(Self(number)),
            None => Err(DomainError::InvalidValue {
                field: "seq",
                reason: "overflowed",
            }),
        }
    }
}

/// The kind of a trace event, as named in the schema.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TraceKind {
    /// `run.started`
    RunStarted,
    /// `agent.message`
    AgentMessage,
    /// `agent.tool_call`
    AgentToolCall,
    /// `agent.tool_result`
    AgentToolResult,
    /// `file.edited`
    FileEdited,
    /// `command.ran`
    CommandRan,
    /// `test.result`
    TestResult,
    /// `usage.reported`
    UsageReported,
    /// `run.finished`
    RunFinished,
}

impl TraceKind {
    /// The kind name used in the schema.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::RunStarted => "run.started",
            Self::AgentMessage => "agent.message",
            Self::AgentToolCall => "agent.tool_call",
            Self::AgentToolResult => "agent.tool_result",
            Self::FileEdited => "file.edited",
            Self::CommandRan => "command.ran",
            Self::TestResult => "test.result",
            Self::UsageReported => "usage.reported",
            Self::RunFinished => "run.finished",
        }
    }
}

/// Payload of `run.started`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunStarted {
    /// The agent plugin that runs the task.
    pub agent: String,
    /// The model the agent uses.
    pub model: ModelName,
    /// The sandbox plugin the run executes in.
    pub sandbox: String,
}

/// Payload of `agent.message`. Also holds agent output the parser does not
/// recognise, so nothing is lost.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentMessage {
    /// Text the agent wrote.
    pub text: String,
}

/// Payload of `agent.tool_call`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolCall {
    /// The tool the agent called.
    pub tool: String,
    /// A summary of the input.
    pub input_summary: String,
}

/// Whether a tool call succeeded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ToolOutcome {
    /// The tool succeeded.
    Success,
    /// The tool failed.
    Failure,
}

/// Payload of `agent.tool_result`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolResult {
    /// The tool that returned.
    pub tool: String,
    /// Success or failure.
    pub outcome: ToolOutcome,
    /// A summary of the output.
    pub output_summary: String,
}

/// Payload of `file.edited`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileEdited {
    /// Path of the file, relative to the repository root.
    pub path: String,
    /// Lines added.
    pub lines_added: u64,
    /// Lines removed.
    pub lines_removed: u64,
}

/// Payload of `command.ran`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandRan {
    /// The command line.
    pub command: String,
    /// The exit code, if the process exited normally.
    pub exit_code: Option<i32>,
    /// How long the command took.
    pub duration: Duration,
}

/// Payload of `test.result`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TestResult {
    /// Tests that passed.
    pub passed: u64,
    /// Tests that failed.
    pub failed: u64,
    /// Tests that were skipped.
    pub skipped: u64,
}

/// Payload of `usage.reported`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UsageReported {
    /// Input tokens.
    pub input_tokens: u64,
    /// Output tokens.
    pub output_tokens: u64,
    /// Cost in millionths of a US dollar, if the agent reports it.
    pub cost_usd_micros: Option<u64>,
}

/// How a run ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
    /// The run produced a pull request.
    Succeeded,
    /// The run ended with an error.
    Failed {
        /// Why the run failed.
        reason: String,
    },
    /// The sandbox stopped the run at its timeout.
    TimedOut {
        /// Why the run was stopped.
        reason: String,
    },
}

/// Payload of `run.finished`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunFinished {
    /// Outcome, with a reason on failure.
    pub outcome: RunOutcome,
}

/// The kind-specific fields of a trace event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TracePayload {
    /// `run.started`
    RunStarted(RunStarted),
    /// `agent.message`
    AgentMessage(AgentMessage),
    /// `agent.tool_call`
    AgentToolCall(ToolCall),
    /// `agent.tool_result`
    AgentToolResult(ToolResult),
    /// `file.edited`
    FileEdited(FileEdited),
    /// `command.ran`
    CommandRan(CommandRan),
    /// `test.result`
    TestResult(TestResult),
    /// `usage.reported`
    UsageReported(UsageReported),
    /// `run.finished`
    RunFinished(RunFinished),
}

impl TracePayload {
    /// The kind this payload belongs to.
    #[must_use]
    pub const fn kind(&self) -> TraceKind {
        match self {
            Self::RunStarted(_) => TraceKind::RunStarted,
            Self::AgentMessage(_) => TraceKind::AgentMessage,
            Self::AgentToolCall(_) => TraceKind::AgentToolCall,
            Self::AgentToolResult(_) => TraceKind::AgentToolResult,
            Self::FileEdited(_) => TraceKind::FileEdited,
            Self::CommandRan(_) => TraceKind::CommandRan,
            Self::TestResult(_) => TraceKind::TestResult,
            Self::UsageReported(_) => TraceKind::UsageReported,
            Self::RunFinished(_) => TraceKind::RunFinished,
        }
    }
}

/// One event in a run's trace: the envelope and its payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TraceEvent {
    /// Schema version.
    pub schema: SchemaVersion,
    /// The run the event belongs to.
    pub run_id: RunId,
    /// Position in the run.
    pub seq: Seq,
    /// When it happened.
    pub at: Timestamp,
    /// Fields for the event's kind.
    pub payload: TracePayload,
}

impl TraceEvent {
    /// Creates an event in the current schema version.
    #[must_use]
    pub const fn new(run_id: RunId, seq: Seq, at: Timestamp, payload: TracePayload) -> Self {
        Self {
            schema: SchemaVersion::CURRENT,
            run_id,
            seq,
            at,
            payload,
        }
    }

    /// The event's kind, derived from its payload.
    #[must_use]
    pub const fn kind(&self) -> TraceKind {
        self.payload.kind()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn payloads() -> Vec<(TracePayload, &'static str)> {
        vec![
            (
                TracePayload::RunStarted(RunStarted {
                    agent: "claude-code".to_owned(),
                    model: ModelName::new("opus").unwrap(),
                    sandbox: "ci".to_owned(),
                }),
                "run.started",
            ),
            (
                TracePayload::AgentMessage(AgentMessage {
                    text: "hello".to_owned(),
                }),
                "agent.message",
            ),
            (
                TracePayload::AgentToolCall(ToolCall {
                    tool: "bash".to_owned(),
                    input_summary: "ls".to_owned(),
                }),
                "agent.tool_call",
            ),
            (
                TracePayload::AgentToolResult(ToolResult {
                    tool: "bash".to_owned(),
                    outcome: ToolOutcome::Success,
                    output_summary: "src".to_owned(),
                }),
                "agent.tool_result",
            ),
            (
                TracePayload::FileEdited(FileEdited {
                    path: "src/lib.rs".to_owned(),
                    lines_added: 3,
                    lines_removed: 1,
                }),
                "file.edited",
            ),
            (
                TracePayload::CommandRan(CommandRan {
                    command: "just check".to_owned(),
                    exit_code: Some(0),
                    duration: Duration::from_secs(2),
                }),
                "command.ran",
            ),
            (
                TracePayload::TestResult(TestResult {
                    passed: 10,
                    failed: 0,
                    skipped: 1,
                }),
                "test.result",
            ),
            (
                TracePayload::UsageReported(UsageReported {
                    input_tokens: 100,
                    output_tokens: 20,
                    cost_usd_micros: None,
                }),
                "usage.reported",
            ),
            (
                TracePayload::RunFinished(RunFinished {
                    outcome: RunOutcome::Failed {
                        reason: "tests failed".to_owned(),
                    },
                }),
                "run.finished",
            ),
        ]
    }

    #[test]
    fn every_payload_maps_to_its_schema_kind() {
        for (payload, name) in payloads() {
            assert_eq!(payload.kind().as_str(), name);
        }
    }

    #[test]
    fn new_event_uses_the_current_schema() {
        let event = TraceEvent::new(
            RunId::new(3),
            Seq::FIRST,
            Timestamp::from_unix_millis(1_000),
            TracePayload::AgentMessage(AgentMessage {
                text: "hi".to_owned(),
            }),
        );
        assert_eq!(event.schema.get(), 1);
        assert_eq!(event.seq.get(), 1);
        assert_eq!(event.kind(), TraceKind::AgentMessage);
    }

    #[test]
    fn seq_starts_at_one_and_has_no_gaps() {
        assert!(matches!(
            Seq::new(0),
            Err(DomainError::InvalidValue { field: "seq", .. })
        ));
        assert_eq!(Seq::FIRST.next().unwrap(), Seq::new(2).unwrap());
        assert!(Seq::new(u64::MAX).unwrap().next().is_err());
    }
}
