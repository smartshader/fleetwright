//! `cargo xtask records`: a new crate, dependency or migration adds or cites a
//! decision record.

use crate::deps::{cargo_deps, npm_deps, section};
use crate::git::Change;
use crate::json;
use anyhow::{Context as _, Result};
use std::collections::BTreeSet;
use std::path::Path;
use toml::Table;

const DECISIONS: &str = "docs/architecture/decisions";

/// Dependency names in a Cargo or npm manifest's text; none if the file does not exist.
/// `workspace` is the text of the root `Cargo.toml` that goes with it, whose
/// `[workspace.dependencies]` table names what `workspace = true` inherits.
fn dep_names(path: &str, text: &str, workspace: &str) -> Result<BTreeSet<String>> {
    if text.trim().is_empty() {
        return Ok(BTreeSet::new());
    }
    let deps = if path.ends_with("package.json") {
        npm_deps(&json::parse(text).with_context(|| format!("parsing {path}"))?)
    } else {
        let manifest = text.parse().with_context(|| format!("parsing {path}"))?;
        let workspace: Table = workspace.parse().context("parsing Cargo.toml")?;
        let inherited = section(&workspace, &["workspace", "dependencies"]);
        cargo_deps(&manifest, inherited.unwrap_or(&Table::new()))
    };
    Ok(deps.into_iter().map(|d| d.name).collect())
}

/// What the change adds that needs a decision record. `workspace` is the
/// text of the root `Cargo.toml` now.
fn additions(change: &Change, workspace: &str) -> Result<Vec<String>> {
    let root = change.files.iter().find(|f| f.path == "Cargo.toml");
    let workspace_before = root.map_or(workspace, |f| f.before.as_str());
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
            let old = dep_names(path, &file.before, workspace_before)?;
            for dep in dep_names(path, &file.after, workspace)?.difference(&old) {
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
    let added = change.files.iter().any(|f| {
        let path = Path::new(&f.path);
        f.new_file && path.parent() == Some(Path::new(DECISIONS)) && f.path.ends_with(".md")
    });
    let mut existing = Vec::new();
    for entry in std::fs::read_dir(root.join(DECISIONS)).context("listing decision records")? {
        existing.push(entry?.file_name().to_string_lossy().into_owned());
    }
    let cited = citations(&change.messages)
        .iter()
        .any(|n| existing.iter().any(|e| e.starts_with(&format!("{n}-"))));
    let manifest = root.join("Cargo.toml");
    let workspace = if manifest.is_file() {
        std::fs::read_to_string(&manifest).context("reading Cargo.toml")?
    } else {
        String::new()
    };
    Ok(check(&additions(change, &workspace)?, added || cited))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testrepo::{DECISIONS, Repo};

    const MANIFEST: &str = "crates/domain/Cargo.toml";

    fn violations(repo: &Repo) -> Vec<String> {
        run(repo.root(), &repo.change()).unwrap()
    }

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
        let cargo = dep_names("a/Cargo.toml", "[dependencies]\nserde = \"1\"\n", "").unwrap();
        assert_eq!(cargo.into_iter().collect::<Vec<_>>(), ["serde"]);
        let npm = dep_names("package.json", r#"{"devDependencies": {"vite": "1"}}"#, "").unwrap();
        assert_eq!(npm.into_iter().collect::<Vec<_>>(), ["vite"]);
        assert!(dep_names("Cargo.toml", "", "").unwrap().is_empty());
    }

    #[test]
    fn a_new_crate_dependency_or_migration_needs_a_record() {
        let repo = Repo::new(&[
            (MANIFEST, "[dependencies]\nserde = \"1\"\n"),
            ("web/package.json", r#"{"dependencies": {"ai": "1"}}"#),
        ]);
        assert_eq!(violations(&repo), Vec::<String>::new());
        repo.write(MANIFEST, "[dependencies]\nserde = \"1\"\nrand = \"1\"\n");
        repo.write(
            "web/package.json",
            r#"{"dependencies": {"ai": "1", "vite": "1"}}"#,
        );
        repo.write("plugins/new/Cargo.toml", "[package]\nname = \"new\"\n");
        repo.commit("feat: more");
        repo.write(
            "plugins/store-postgres/migrations/0001_init.sql",
            "select 1;\n",
        );
        let found = violations(&repo);
        for expected in [
            "new dependency `rand` in crates/domain/Cargo.toml",
            "new dependency `vite` in web/package.json",
            "new crate plugins/new/Cargo.toml",
            "new migration plugins/store-postgres/migrations/0001_init.sql",
        ] {
            assert!(found.iter().any(|v| v.starts_with(expected)), "{expected}");
        }
        assert_eq!(found.len(), 4, "{found:?}");
    }

    #[test]
    fn inheriting_a_renamed_dependency_is_not_a_new_one() {
        let shared = |package: &str| {
            format!(
                "[workspace.dependencies]\ncodec = {{ package = \"{package}\", version = \"1\" }}\n"
            )
        };
        let own = "[dependencies]\ncodec = { package = \"serde\", version = \"1\" }\n";
        let repo = Repo::new(&[("Cargo.toml", &shared("serde")), (MANIFEST, own)]);
        repo.write(MANIFEST, "[dependencies]\ncodec = { workspace = true }\n");
        assert_eq!(violations(&repo), Vec::<String>::new());
        repo.write("Cargo.toml", &shared("rand"));
        let found = violations(&repo);
        for manifest in ["Cargo.toml", MANIFEST] {
            let expected = format!("new dependency `rand` in {manifest} ");
            assert!(found.iter().any(|v| v.starts_with(&expected)), "{found:?}");
        }
        assert_eq!(found.len(), 2, "{found:?}");
    }

    #[test]
    fn only_an_existing_record_can_be_cited() {
        let repo = Repo::new(&[(MANIFEST, "")]);
        repo.write(MANIFEST, "[dependencies]\nrand = \"1\"\n");
        repo.commit("feat: add rand\n\nSee decision 0042.");
        assert_eq!(violations(&repo).len(), 1);
        repo.git(&[
            "commit",
            "--quiet",
            "--allow-empty",
            "--message",
            "docs: per decision 0009",
        ]);
        assert_eq!(violations(&repo), Vec::<String>::new());
    }

    #[test]
    fn a_new_record_must_sit_in_the_decisions_directory() {
        let repo = Repo::new(&[(MANIFEST, "")]);
        repo.write(MANIFEST, "[dependencies]\nrand = \"1\"\n");
        repo.write(&format!("{DECISIONS}-notes.md"), "# notes\n");
        assert_eq!(violations(&repo).len(), 1);
        repo.write(&format!("{DECISIONS}/0011-rand.md"), "# 0011\n");
        assert_eq!(violations(&repo), Vec::<String>::new());
    }
}
