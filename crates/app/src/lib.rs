//! Fleetwright application layer: use cases, port traits, port data types and
//! application errors. Depends on `domain` only and does no IO.
//! See `docs/architecture/03-ports.md`.

#[cfg(any(test, feature = "conformance"))]
pub mod conformance;
mod error;
mod store;

pub use error::{AppError, PortError};
pub use store::{DeliveryId, StorePort, TaskFilter};
