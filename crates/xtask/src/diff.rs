//! `cargo xtask diff`: new suppressions, removed or skipped tests, more than
//! one component, and the size cap, all against `main`.

use crate::git::{Change, FileDiff};
use crate::read_toml;
use anyhow::Result;
use std::collections::BTreeSet;
use std::path::Path;
use toml::Value;

/// Changed lines allowed in one pull request, lock and generated files excluded.
pub const SIZE_CAP: usize = 600;

/// Source files the suppression and test rules look at.
const CODE: [&str; 6] = [".rs", ".ts", ".js", ".svelte", ".tsx", ".jsx"];

/// Markers are split so this file does not trip its own check.
const SUPPRESSIONS: [&str; 9] = [
    concat!("#[al", "low("),
    concat!("#![al", "low("),
    concat!("#[ex", "pect("),
    concat!("#![ex", "pect("),
    concat!("@ts-ig", "nore"),
    concat!("@ts-expect", "-error"),
    concat!("@ts-no", "check"),
    concat!("eslint-dis", "able"),
    concat!("svelte-ig", "nore"),
];
const TS_SKIPS: [&str; 5] = [
    concat!(".sk", "ip("),
    concat!(".on", "ly("),
    concat!(".to", "do("),
    concat!("xi", "t("),
    concat!("xdes", "cribe("),
];

/// An approved suppression: the file and the rule it names.
pub struct Approved {
    pub file: String,
    pub rule: String,
}

fn is_rust(path: &str) -> bool {
    path.ends_with(".rs")
}

fn is_test(path: &str, line: &str) -> bool {
    let line = line.trim_start();
    if is_rust(path) {
        line.starts_with(concat!("#[te", "st]"))
            || (line.starts_with("#[") && line.contains(concat!("::te", "st")))
    } else {
        ["it", "test"]
            .iter()
            .any(|f| line.starts_with(&format!("{f}(")) || line.starts_with(&format!("{f}.each")))
    }
}

fn is_skip(path: &str, line: &str) -> bool {
    let line = line.trim_start();
    if is_rust(path) {
        return line.starts_with(concat!("#[ig", "nore"));
    }
    TS_SKIPS.iter().any(|marker| line.contains(marker))
}

/// The component a path belongs to; `None` for docs and repository-wide files.
pub fn component(path: &str) -> Option<String> {
    let mut parts = path.split('/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(top @ ("crates" | "plugins" | "packages")), Some(name), Some(_)) => {
            Some(format!("{top}/{name}"))
        }
        (Some(top @ ("web" | "infra")), Some(_), _) => Some(top.to_owned()),
        _ => None,
    }
}

/// Checks a change. Returns one message per violation.
pub fn check(files: &[FileDiff], approved: &[Approved]) -> Vec<String> {
    let mut violations = Vec::new();
    let (mut tests_added, mut tests_removed) = (0, 0);
    for file in files
        .iter()
        .filter(|f| CODE.iter().any(|ext| f.path.ends_with(ext)))
    {
        let path = file.path.as_str();
        for line in &file.added {
            let suppressed = SUPPRESSIONS.iter().any(|marker| line.contains(marker));
            if suppressed
                && !approved
                    .iter()
                    .any(|a| a.file == path && line.contains(&a.rule))
            {
                violations.push(format!(
                    "{path}: new lint suppression not in approved-suppressions.toml: `{}`",
                    line.trim()
                ));
            }
            if is_skip(path, line) {
                violations.push(format!("{path}: skipped test: `{}`", line.trim()));
            }
        }
        tests_added += file.added.iter().filter(|l| is_test(path, l)).count();
        tests_removed += file.removed.iter().filter(|l| is_test(path, l)).count();
    }
    if tests_removed > tests_added {
        violations.push(format!(
            "{tests_removed} tests removed but only {tests_added} added"
        ));
    }
    let components: BTreeSet<String> = files
        .iter()
        .filter_map(|f| component(&f.path))
        .filter(|c| c != "crates/app")
        .collect();
    if components.len() > 1 {
        let list: Vec<String> = components.into_iter().collect();
        violations.push(format!(
            "touches more than one component: {}",
            list.join(", ")
        ));
    }
    let size: usize = files
        .iter()
        .filter(|f| !f.generated)
        .map(|f| f.added.len() + f.removed.len())
        .sum();
    if size > SIZE_CAP {
        violations.push(format!("{size} changed lines, over the cap of {SIZE_CAP}"));
    }
    violations
}

/// Runs the check over `change` in the repository at `root`.
pub fn run(root: &Path, change: &Change) -> Result<Vec<String>> {
    let list = read_toml(&root.join("docs/architecture/approved-suppressions.toml"))?;
    let entries = list
        .get("suppression")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let text = |entry: &Value, key: &str| {
        entry
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let approved: Vec<Approved> = entries
        .iter()
        .map(|e| Approved {
            file: text(e, "file"),
            rule: text(e, "rule"),
        })
        .collect();
    Ok(check(&change.files, &approved))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &str, added: &[&str], removed: &[&str]) -> FileDiff {
        let lines = |l: &[&str]| l.iter().map(|s| (*s).to_owned()).collect();
        FileDiff {
            path: path.to_owned(),
            added: lines(added),
            removed: lines(removed),
            ..FileDiff::default()
        }
    }

    #[test]
    fn a_clean_change_passes() {
        let test_attr = concat!("#[te", "st]");
        let files = [
            file(
                "crates/domain/src/run.rs",
                &["fn a() {}", test_attr, "x.iter().skip(1)"],
                &[test_attr],
            ),
            file("crates/app/src/lib.rs", &["pub fn b() {}"], &[]),
            file("docs/notes.md", &[concat!("#[al", "low(x)]")], &[]),
            file("Cargo.toml", &["[workspace]"], &[]),
        ];
        assert_eq!(check(&files, &[]), Vec::<String>::new());
        assert!(check(&[], &[]).is_empty());
    }

    #[test]
    fn suppressions_need_approval() {
        let line = concat!("#[al", "low(clippy::too_many_lines, reason = \"x\")]");
        let files = [
            file("crates/app/src/a.rs", &[line], &[]),
            file("web/src/a.ts", &[concat!("// @ts-ig", "nore")], &[]),
        ];
        assert_eq!(check(&files, &[]).len(), 2);
        let approved = [Approved {
            file: "crates/app/src/a.rs".into(),
            rule: "clippy::too_many_lines".into(),
        }];
        assert_eq!(check(&files[..1], &approved), Vec::<String>::new());
    }

    #[test]
    fn removed_and_skipped_tests_fail() {
        let removed = [file(
            "crates/app/src/a.rs",
            &[],
            &[concat!("    #[tokio::te", "st]")],
        )];
        assert_eq!(check(&removed, &[]), ["1 tests removed but only 0 added"]);
        let skipped = [
            file("crates/app/src/a.rs", &[concat!("#[ig", "nore]")], &[]),
            file(
                "web/src/a.test.ts",
                &[concat!("it.sk", "ip('x', () => {});")],
                &[],
            ),
        ];
        assert_eq!(check(&skipped, &[]).len(), 2);
    }

    #[test]
    fn more_than_one_component_fails() {
        let files = [
            file("plugins/forge-github/src/lib.rs", &["a"], &[]),
            file("web/src/app.ts", &["b"], &[]),
        ];
        assert_eq!(
            check(&files, &[]),
            ["touches more than one component: plugins/forge-github, web"]
        );
    }

    #[test]
    fn oversized_diffs_fail_unless_generated() {
        let lines = vec!["x"; SIZE_CAP + 1];
        let mut big = file("crates/domain/src/a.rs", &lines, &[]);
        assert_eq!(
            check(std::slice::from_ref(&big), &[]),
            ["601 changed lines, over the cap of 600"]
        );
        big.generated = true;
        assert!(check(&[big], &[]).is_empty());
    }
}
