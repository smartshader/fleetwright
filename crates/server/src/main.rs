//! Fleetwright server: the composition root. It wires plugins into the
//! application and runs the HTTP API and the scheduler loop.
//! See `docs/architecture/01-layers.md` and `docs/architecture/04-plugins.md`.

// Wired dependencies with no items in use yet.
use agent_claude as _;
use app as _;
use domain as _;
use forge_github as _;
use sandbox_ci as _;
use store_postgres as _;

fn main() {}
