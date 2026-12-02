//! The domain error type. See `docs/architecture/06-errors.md`.

use std::fmt;

use crate::run::{RunAction, RunState};
use crate::task::{TaskAction, TaskState};

/// Which configured limit was reached.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LimitKind {
    /// Runs allowed per task.
    MaxAttempts,
    /// Times review feedback may re-queue a task.
    MaxReviewRounds,
}

impl LimitKind {
    /// The configuration name of the limit.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::MaxAttempts => "max_attempts",
            Self::MaxReviewRounds => "max_review_rounds",
        }
    }
}

/// An error raised by a domain rule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DomainError {
    /// A task transition that the state machine does not allow.
    InvalidTaskTransition {
        /// The state the task was in.
        from: TaskState,
        /// The transition that was attempted.
        action: TaskAction,
    },
    /// A run transition that the state machine does not allow.
    InvalidRunTransition {
        /// The state the run was in.
        from: RunState,
        /// The transition that was attempted.
        action: RunAction,
    },
    /// A configured limit has been reached.
    LimitReached {
        /// The limit that was reached.
        limit: LimitKind,
    },
    /// A value does not satisfy the rules for its field.
    InvalidValue {
        /// The field that was rejected.
        field: &'static str,
        /// Why it was rejected.
        reason: &'static str,
    },
}

impl fmt::Display for DomainError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidTaskTransition { from, action } => {
                write!(f, "task cannot {} while {}", action.as_str(), from.as_str())
            }
            Self::InvalidRunTransition { from, action } => {
                write!(f, "run cannot {} while {}", action.as_str(), from.as_str())
            }
            Self::LimitReached { limit } => write!(f, "limit reached: {}", limit.as_str()),
            Self::InvalidValue { field, reason } => write!(f, "invalid {field}: {reason}"),
        }
    }
}

impl std::error::Error for DomainError {}
