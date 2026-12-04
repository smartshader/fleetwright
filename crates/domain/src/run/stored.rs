//! A run as a store keeps it.

use serde::{Deserialize, Serialize};

use super::{Attempt, Run, RunState};
use crate::ids::{RunId, TaskId};

/// Every field of a run, for saving it and rebuilding it with `Run::from`.
/// No rule ties one field to another, so any combination is a valid run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredRun {
    /// Run identifier.
    pub id: RunId,
    /// The task this run belongs to.
    pub task_id: TaskId,
    /// Which attempt at the task this is.
    pub attempt: Attempt,
    /// Review comments or check failures that caused this run, if any.
    pub feedback: Option<String>,
    /// The state the run was in.
    pub state: RunState,
}

impl From<StoredRun> for Run {
    fn from(stored: StoredRun) -> Self {
        Self {
            id: stored.id,
            task_id: stored.task_id,
            attempt: stored.attempt,
            feedback: stored.feedback,
            state: stored.state,
        }
    }
}

impl From<Run> for StoredRun {
    fn from(run: Run) -> Self {
        Self {
            id: run.id,
            task_id: run.task_id,
            attempt: run.attempt,
            feedback: run.feedback,
            state: run.state,
        }
    }
}
