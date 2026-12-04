//! Port and use-case errors. See `docs/architecture/06-errors.md`.

use domain::DomainError;

/// An error returned by a port. Plugins map their library's errors to one of
/// these kinds. The reason is static text so that no secret can end up in it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PortError {
    /// The thing asked for does not exist.
    #[error("not found: {0}")]
    NotFound(&'static str),
    /// The request clashes with what is already there.
    #[error("conflict: {0}")]
    Conflict(&'static str),
    /// The other side refused the request.
    #[error("rejected: {0}")]
    Rejected(&'static str),
    /// The other side cannot be reached or cannot answer now. The only kind
    /// worth retrying.
    #[error("unavailable: {0}")]
    Unavailable(&'static str),
    /// The request or the data in it is not valid.
    #[error("invalid: {0}")]
    Invalid(&'static str),
}

/// An error returned by a use case.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AppError {
    /// A domain rule was broken.
    #[error(transparent)]
    Domain(#[from] DomainError),
    /// A port failed.
    #[error(transparent)]
    Port(#[from] PortError),
}
