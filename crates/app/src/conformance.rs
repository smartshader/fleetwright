//! Conformance suites, one per extension point, and an in-memory fake of each
//! port. A suite defines correct behaviour: a plugin runs it from its own
//! tests, which supply the async runtime. A suite panics on wrong behaviour
//! and returns an error if the port fails where it should not.

mod memory_store;
mod store;

pub use memory_store::InMemoryStore;
pub use store::store_suite;
