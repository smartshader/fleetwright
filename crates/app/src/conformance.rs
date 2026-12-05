//! Conformance suites, one per extension point, and an in-memory fake of each
//! port. A suite defines correct behaviour: a plugin runs it from its own
//! tests, which supply the async runtime. A suite panics on wrong behaviour
//! and returns an error if the port fails where it should not.

use std::fmt::Debug;
use std::mem::discriminant;

use crate::error::PortError;

mod forge;
mod memory_forge;
mod memory_store;
mod store;

pub use forge::{
    ForgeSender, ForgeWorld, IssueSeed, Signing, forge_inbound_suite, forge_issue_suite,
    forge_write_suite,
};
pub use memory_forge::InMemoryForge;
pub use memory_store::InMemoryStore;
pub use store::store_suite;

fn assert_fails<T: Debug>(result: Result<T, PortError>, kind: fn(&'static str) -> PortError) {
    let wanted = kind("any reason");
    let matched = matches!(&result, Err(e) if discriminant(e) == discriminant(&wanted));
    assert!(matched, "expected `{wanted}`, got {result:?}");
}
