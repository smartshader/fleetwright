//! `cargo xtask records`: a new crate, dependency or migration adds or cites a
//! decision record.

use crate::deps::{cargo_deps, npm_deps};
use crate::git::{Change, git};
use crate::json;
use anyhow::{Context as _, Result};
use std::collections::BTreeSet;
use std::path::Path;

const DECISIONS: &str = "docs/architecture/decisions";

/// Dependency names in a Cargo or npm manifest's text.
fn dep_names(path: &str, text: Option<&str>) -> Result<BTreeSet<String>> {
    let Some(text) = text else {
        return Ok(BTreeSet::new());
    };
    let deps = if path.ends_with("package.json") {
        npm_deps(&json::parse(text).with_context(|| format!("parsing {path}"))?)
    } else {
        cargo_deps(&text.parse().with_context(|| format!("parsing {path}"))?)
    };
    Ok(deps.into_iter().map(|d| d.name).collect())
}

/// What the change adds that needs a decision record.
fn additions(root: &Path, change: &Change) -> Result<Vec<String>> {
    let mut found = Vec::new();
    for file in &change.files {
        let path = file.path.as_str();
        let name = path.rsplit('/').next().unwrap_or(path);
        if file.new_file && name == "Cargo.toml" && path != "Cargo.toml" {
            found.push(format!("new crate {path}"));
        }
        if file.new_file && path.split('/').any(|part| part == "migrations") {
            found.push(format!("new migration {path}"));
        }
        if name == "Cargo.toml" || name == "package.json" {
            let before = if file.new_file {
                None
            } else {
                Some(git(root, &["show", &format!("{}:{path}", change.base)])?)
            };
            let now = root.join(path);
            let after = if now.is_file() {
                Some(std::fs::read_to_string(&now)?)
            } else {
                None
            };
            let old = dep_names(path, before.as_deref())?;
            for dep in dep_names(path, after.as_deref())?.difference(&old) {
                found.push(format!("new dependency `{dep}` in {path}"));
            }
        }
    }
    Ok(found)
}

/// Record numbers cited in `text` as `decision 0009`, `decisions/0009` or `ADR 0009`.
pub fn citations(text: &str) -> Vec<String> {
    let lower = text.to_lowercase();
    let mut cited = Vec::new();
    for word in ["decision", "adr"] {
        for (at, _) in lower.match_indices(word) {
            let rest = lower[at + word.len()..].trim_start_matches(['s', '/', ' ', '#', ':']);
            let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
            if digits.len() == 4 {
                cited.push(digits);
            }
        }
    }
    cited
}

/// Checks a change: anything in `additions` needs a record added or cited.
pub fn check(additions: &[String], has_record: bool) -> Vec<String> {
    if has_record {
        return Vec::new();
    }
    let hint = "add a decision record or cite one in a commit message, e.g. `decision 0009`";
    additions
        .iter()
        .map(|a| format!("{a} needs a decision record: {hint}"))
        .collect()
}

/// Runs the check over `change` in the repository at `root`.
pub fn run(root: &Path, change: &Change) -> Result<Vec<String>> {
    let added = change
        .files
        .iter()
        .any(|f| f.new_file && f.path.starts_with(DECISIONS) && f.path.ends_with(".md"));
    let mut existing = Vec::new();
    for entry in std::fs::read_dir(root.join(DECISIONS)).context("listing decision records")? {
        existing.push(entry?.file_name().to_string_lossy().into_owned());
    }
    let cited = citations(&change.messages)
        .iter()
        .any(|n| existing.iter().any(|e| e.starts_with(&format!("{n}-"))));
    Ok(check(&additions(root, change)?, added || cited))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_citations() {
        let text = "feat: add xtask\n\nFollows Decision 0009 and decisions/0010-async.md, ADR #0003; not decision 12.";
        assert_eq!(citations(text), ["0009", "0010", "0003"]);
        assert!(citations("no records here").is_empty());
    }

    #[test]
    fn additions_need_a_record() {
        assert!(check(&[], false).is_empty());
        let additions = ["new dependency `rand` in crates/domain/Cargo.toml".to_owned()];
        assert_eq!(check(&additions, false).len(), 1);
        assert!(check(&additions, true).is_empty());
    }

    #[test]
    fn reads_dependency_names_from_both_manifest_kinds() {
        let cargo = dep_names("a/Cargo.toml", Some("[dependencies]\nserde = \"1\"\n")).unwrap();
        assert_eq!(cargo.into_iter().collect::<Vec<_>>(), ["serde"]);
        let npm = dep_names(
            "package.json",
            Some(r#"{"devDependencies": {"vite": "1"}}"#),
        )
        .unwrap();
        assert_eq!(npm.into_iter().collect::<Vec<_>>(), ["vite"]);
        assert!(dep_names("Cargo.toml", None).unwrap().is_empty());
    }
}
