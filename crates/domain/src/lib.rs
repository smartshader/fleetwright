//! Fleetwright domain layer: tasks, runs, state machines, trace event types
//! and domain errors. Depends on nothing else in the workspace and does no IO.
//! See `docs/architecture/02-domain.md`.

mod error;
mod ids;
mod limits;
mod run;
#[cfg(test)]
mod serde_tests;
mod task;
mod trace;

pub use error::{DomainError, LimitKind};
pub use ids::{IssueNumber, ModelName, Repository, RunId, TaskId, Timestamp};
pub use limits::Limits;
pub use run::{Attempt, NewRun, Run, RunAction, RunState, StoredRun};
pub use task::{NewTask, StoredTask, Task, TaskAction, TaskState, WorkType};
pub use trace::{
    AgentMessage, CommandRan, FileEdited, RunFinished, RunOutcome, RunStarted, SchemaVersion, Seq,
    TestResult, ToolCall, ToolOutcome, ToolResult, TraceEvent, TraceKind, TracePayload,
    UsageReported,
};
