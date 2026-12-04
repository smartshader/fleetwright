//! Fleetwright repository checks, run as `cargo xtask <check>` and wired into
//! `just check`. See `docs/architecture/decisions/0009-build-tooling.md`.

mod commits;
mod deps;
mod diff;
mod git;
mod json;
mod lex;
mod records;
mod scan;
#[cfg(test)]
mod testrepo;

use std::path::Path;
use std::process::ExitCode;

fn main() -> ExitCode {
    let check = std::env::args().nth(1).unwrap_or_default();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = match check.as_str() {
        "commits" => commits::run(&root),
        "deps" => deps::run(&root),
        "diff" => git::Change::collect(&root).and_then(|c| diff::run(&root, &c)),
        "records" => git::Change::collect(&root).and_then(|c| records::run(&root, &c)),
        _ => {
            eprintln!("usage: cargo xtask <commits|deps|diff|records>");
            return ExitCode::from(2);
        }
    };
    match result {
        Ok(violations) if violations.is_empty() => {
            println!("xtask {check}: ok");
            ExitCode::SUCCESS
        }
        Ok(violations) => {
            for violation in &violations {
                eprintln!("xtask {check}: {violation}");
            }
            ExitCode::FAILURE
        }
        Err(error) => {
            eprintln!("xtask {check}: {error:#}");
            ExitCode::FAILURE
        }
    }
}

/// Reads and parses a TOML file.
fn read_toml(path: &Path) -> anyhow::Result<toml::Table> {
    use anyhow::Context as _;
    let text =
        std::fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    text.parse()
        .with_context(|| format!("parsing {}", path.display()))
}
