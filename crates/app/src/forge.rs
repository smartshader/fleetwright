//! The code host port. See `docs/architecture/03-ports.md`, "ForgePort".

use std::num::NonZeroU64;

use async_trait::async_trait;
use domain::{DomainError, IssueNumber, Repository};
use serde::{Deserialize, Serialize};

use crate::error::PortError;
use crate::store::DeliveryId;

/// One HTTP header of a webhook delivery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Header {
    /// The header name, as received.
    pub name: String,
    /// The header value.
    pub value: String,
}

/// An issue on the forge.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct IssueRef {
    /// The repository the issue belongs to.
    pub repo: Repository,
    /// The issue number.
    pub number: IssueNumber,
}

/// A pull request number on the forge. Never zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct PullRequestNumber(NonZeroU64);

impl PullRequestNumber {
    /// Validates a pull request number.
    ///
    /// # Errors
    ///
    /// [`DomainError::InvalidValue`] if `value` is zero.
    pub fn new(value: u64) -> Result<Self, DomainError> {
        let zero = DomainError::InvalidValue {
            field: "pull_request",
            reason: "must be greater than zero",
        };
        NonZeroU64::new(value).map(Self).ok_or(zero)
    }

    /// The pull request number.
    #[must_use]
    pub const fn get(self) -> u64 {
        self.0.get()
    }
}

/// A pull request on the forge.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct PullRequestRef {
    /// The repository the pull request belongs to.
    pub repo: Repository,
    /// The pull request number.
    pub number: PullRequestNumber,
    /// The branch it was opened from.
    pub branch: String,
}

/// Whether an author's text may be trusted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthorRole {
    /// Maintains the repository.
    Maintainer,
    /// Anyone else. Their text is untrusted input.
    Other,
}

/// Something that happened on the forge that the core acts on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ForgeEvent {
    /// An issue was opened or changed.
    IssueChanged {
        /// The issue.
        issue: IssueRef,
    },
    /// An issue was closed.
    IssueClosed {
        /// The issue.
        issue: IssueRef,
    },
    /// A check failed on a pull request.
    CheckFailed {
        /// The pull request.
        pull_request: PullRequestRef,
        /// The name of the check.
        check: String,
        /// What the check reported.
        summary: String,
    },
    /// A reviewer commented on a pull request.
    ReviewComment {
        /// The pull request.
        pull_request: PullRequestRef,
        /// The role of whoever wrote the comment.
        author_role: AuthorRole,
        /// The comment text.
        body: String,
    },
    /// A pull request was merged or closed.
    PullRequestClosed {
        /// The pull request.
        pull_request: PullRequestRef,
        /// Whether it was merged.
        merged: bool,
    },
}

/// A webhook delivery whose signature checked out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerifiedDelivery {
    /// The same for every redelivery, for `StorePort::record_delivery`.
    pub id: DeliveryId,
    /// What happened, or `None` for anything the core ignores.
    pub event: Option<ForgeEvent>,
}

/// An issue as the forge holds it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueDetails {
    /// The issue.
    pub issue: IssueRef,
    /// Its title.
    pub title: String,
    /// Its body.
    pub body: String,
    /// Whether it is closed.
    pub closed: bool,
    /// The names of its labels.
    pub labels: Vec<String>,
    /// The name of its milestone, if it is in one.
    pub milestone: Option<String>,
    /// The role of whoever wrote it.
    pub author_role: AuthorRole,
    /// The issues in the same repository that it depends on.
    pub depends_on: Vec<IssueNumber>,
}

/// A pull request to open.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewPullRequest {
    /// The issue to link it to.
    pub issue: IssueRef,
    /// The task branch to open it from.
    pub branch: String,
    /// Its title.
    pub title: String,
    /// Its description.
    pub body: String,
}

/// Progress to report on an issue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Status {
    /// Work has started.
    Started,
    /// A pull request is open.
    PullRequestOpened {
        /// The pull request.
        pull_request: PullRequestRef,
    },
    /// The work failed.
    Failed {
        /// Why. It is published on the forge, so it must hold no secret.
        reason: String,
    },
}

/// The code host.
#[async_trait]
pub trait ForgePort: Send + Sync {
    /// Checks a webhook signature and reads the payload. Fails with
    /// [`PortError::Rejected`] if it is unsigned or wrongly signed, and with
    /// [`PortError::Invalid`] if it is signed but cannot be read.
    async fn verify_delivery(
        &self,
        headers: &[Header],
        body: &[u8],
    ) -> Result<VerifiedDelivery, PortError>;

    /// Reads an issue. Fails with [`PortError::NotFound`] if there is none.
    async fn fetch_issue(&self, issue: &IssueRef) -> Result<IssueDetails, PortError>;

    /// Lists the open issues in the active milestone that carry a model label
    /// and were written by a maintainer, in no particular order.
    async fn eligible_issues(&self, repo: &Repository) -> Result<Vec<IssueDetails>, PortError>;

    /// Opens a pull request from a task branch, linked to its issue.
    ///
    /// Fails with [`PortError::NotFound`] if the issue or the branch does not
    /// exist, and with [`PortError::Conflict`] if the branch already has an
    /// open pull request.
    async fn open_pull_request(&self, new: &NewPullRequest) -> Result<PullRequestRef, PortError>;

    /// Comments on an issue. Fails with [`PortError::NotFound`] if there is
    /// none.
    async fn post_status(&self, issue: &IssueRef, status: &Status) -> Result<(), PortError>;
}

#[cfg(test)]
mod tests {
    use serde::de::DeserializeOwned;

    use super::*;
    use crate::store::TaskFilter;

    fn serialisable<T: Serialize + DeserializeOwned>() {}

    #[test]
    fn port_data_is_serialisable() {
        serialisable::<(DeliveryId, TaskFilter, Header, VerifiedDelivery)>();
        serialisable::<(IssueDetails, PullRequestNumber, NewPullRequest, Status)>();
    }
}
