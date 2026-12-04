//! A task as a store keeps it.

use serde::{Deserialize, Serialize};

use super::{Task, TaskState, WorkType};
use crate::error::DomainError;
use crate::ids::{IssueNumber, ModelName, Repository, TaskId};

/// Every field of a task, for saving it and rebuilding it. Convert it with
/// `Task::try_from`, which checks the fields against each other.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredTask {
    /// Task identifier.
    pub id: TaskId,
    /// The repository the issue belongs to.
    pub repo: Repository,
    /// The issue number on the forge.
    pub issue: IssueNumber,
    /// The issues that must be finished before this task may start.
    pub depends_on: Vec<IssueNumber>,
    /// Design or implementation.
    pub work_type: WorkType,
    /// The model the agent must use.
    pub model: ModelName,
    /// The state the task was in.
    pub state: TaskState,
    /// How many times review feedback had re-queued the task.
    pub review_rounds: u32,
}

impl TryFrom<StoredTask> for Task {
    type Error = DomainError;

    /// Rebuilds a task. Fails with [`DomainError::InvalidValue`] if a
    /// `Blocked` or `Queued` task has review rounds: no transition leads back
    /// to those states.
    fn try_from(stored: StoredTask) -> Result<Self, Self::Error> {
        let never_reviewed = matches!(stored.state, TaskState::Blocked | TaskState::Queued);
        if never_reviewed && stored.review_rounds != 0 {
            return Err(DomainError::InvalidValue {
                field: "review_rounds",
                reason: "must be zero for a blocked or queued task",
            });
        }
        Ok(Self {
            id: stored.id,
            repo: stored.repo,
            issue: stored.issue,
            depends_on: stored.depends_on,
            work_type: stored.work_type,
            model: stored.model,
            state: stored.state,
            review_rounds: stored.review_rounds,
        })
    }
}

impl From<Task> for StoredTask {
    fn from(task: Task) -> Self {
        Self {
            id: task.id,
            repo: task.repo,
            issue: task.issue,
            depends_on: task.depends_on,
            work_type: task.work_type,
            model: task.model,
            state: task.state,
            review_rounds: task.review_rounds,
        }
    }
}
