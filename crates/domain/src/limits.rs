//! The three configurable limits of the MVP. See
//! `docs/architecture/02-domain.md`, "Limits in the MVP".

use crate::error::DomainError;

/// Limits that bound retries, review rounds and concurrency.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    max_attempts: u32,
    max_review_rounds: u32,
    max_active_tasks: u32,
}

impl Limits {
    /// Validates a set of limits.
    ///
    /// # Errors
    ///
    /// [`DomainError::InvalidValue`] if `max_attempts` or `max_active_tasks`
    /// is zero.
    pub const fn new(
        max_attempts: u32,
        max_review_rounds: u32,
        max_active_tasks: u32,
    ) -> Result<Self, DomainError> {
        if max_attempts == 0 {
            return Err(DomainError::InvalidValue {
                field: "max_attempts",
                reason: "must be at least 1",
            });
        }
        if max_active_tasks == 0 {
            return Err(DomainError::InvalidValue {
                field: "max_active_tasks",
                reason: "must be at least 1",
            });
        }
        Ok(Self {
            max_attempts,
            max_review_rounds,
            max_active_tasks,
        })
    }

    /// Runs allowed per task before it fails.
    #[must_use]
    pub const fn max_attempts(self) -> u32 {
        self.max_attempts
    }

    /// Times review feedback may re-queue a task.
    #[must_use]
    pub const fn max_review_rounds(self) -> u32 {
        self.max_review_rounds
    }

    /// Tasks that may be claimed, running or awaiting review at once.
    #[must_use]
    pub const fn max_active_tasks(self) -> u32 {
        self.max_active_tasks
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_zero_attempts_and_zero_active_tasks() {
        assert!(matches!(
            Limits::new(0, 1, 1),
            Err(DomainError::InvalidValue {
                field: "max_attempts",
                ..
            })
        ));
        assert!(matches!(
            Limits::new(1, 1, 0),
            Err(DomainError::InvalidValue {
                field: "max_active_tasks",
                ..
            })
        ));
    }

    #[test]
    fn allows_zero_review_rounds() {
        let limits = Limits::new(3, 0, 1).unwrap();
        assert_eq!(
            (
                limits.max_attempts(),
                limits.max_review_rounds(),
                limits.max_active_tasks()
            ),
            (3, 0, 1)
        );
    }
}
