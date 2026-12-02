//! The change under review: the working tree against its merge base with `main`.

use anyhow::{Context as _, Result, bail};
use std::path::Path;
use std::process::Command;

/// Lock files, excluded from the size cap.
const LOCK_FILES: [&str; 4] = [
    "Cargo.lock",
    "pnpm-lock.yaml",
    "package-lock.json",
    "yarn.lock",
];

/// One file's change against the base.
#[derive(Debug, Default, Clone)]
pub struct FileDiff {
    pub path: String,
    pub new_file: bool,
    /// A lock file or a generated file; excluded from the size cap.
    pub generated: bool,
    pub added: Vec<String>,
    pub removed: Vec<String>,
}

/// Everything the diff-based checks need.
#[derive(Debug, Default)]
pub struct Change {
    /// The merge base with `main`.
    pub base: String,
    pub files: Vec<FileDiff>,
    /// Messages of the commits since the base.
    pub messages: String,
}

/// Runs git in `root` and returns its output.
pub fn git(root: &Path, args: &[&str]) -> Result<String> {
    let output = Command::new("git")
        .current_dir(root)
        .args(args)
        .output()
        .context("running git")?;
    if !output.status.success() {
        bail!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

impl Change {
    /// Reads the change in the repository at `root`, including uncommitted and untracked files.
    pub fn collect(root: &Path) -> Result<Self> {
        let main = ["origin/main", "main"]
            .into_iter()
            .find(|r| {
                git(
                    root,
                    &[
                        "rev-parse",
                        "--verify",
                        "--quiet",
                        &format!("{r}^{{commit}}"),
                    ],
                )
                .is_ok()
            })
            .context("no `origin/main` or `main` branch to compare against")?;
        let base = git(root, &["merge-base", main, "HEAD"])?.trim().to_owned();
        let mut files = parse_diff(&git(
            root,
            &["diff", "--no-color", "--no-renames", "--unified=0", &base],
        )?);
        for path in git(root, &["ls-files", "--others", "--exclude-standard"])?.lines() {
            let text = String::from_utf8_lossy(&std::fs::read(root.join(path))?).into_owned();
            let added = text.lines().map(str::to_owned).collect();
            files.push(FileDiff {
                path: path.to_owned(),
                new_file: true,
                added,
                ..FileDiff::default()
            });
        }
        for file in &mut files {
            let name = file.path.rsplit('/').next().unwrap_or_default();
            let head = std::fs::read_to_string(root.join(&file.path)).unwrap_or_default();
            let marker = concat!("@gener", "ated");
            file.generated = LOCK_FILES.contains(&name)
                || file.path.split('/').any(|part| part == ".sqlx")
                || head.lines().take(5).any(|line| line.contains(marker));
        }
        let messages = git(root, &["log", "--format=%B", &format!("{base}..HEAD")])?;
        Ok(Self {
            base,
            files,
            messages,
        })
    }
}

/// Parses `git diff --unified=0` output into per-file changes.
pub fn parse_diff(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    let mut in_hunk = false;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            let path = rest.rsplit_once(" b/").map_or(rest, |(_, path)| path);
            files.push(FileDiff {
                path: path.to_owned(),
                ..FileDiff::default()
            });
            in_hunk = false;
        } else if let Some(file) = files.last_mut() {
            if line.starts_with("@@") {
                in_hunk = true;
            } else if !in_hunk {
                file.new_file |= line.starts_with("new file mode");
            } else if let Some(added) = line.strip_prefix('+') {
                file.added.push(added.to_owned());
            } else if let Some(removed) = line.strip_prefix('-') {
                file.removed.push(removed.to_owned());
            }
        }
    }
    files
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_added_removed_and_new_files() {
        let text = "diff --git a/x.rs b/x.rs\nindex 1..2 100644\n--- a/x.rs\n+++ b/x.rs\n@@ -1 +1 @@\n-old\n+new\n+--- dashes\n\
                    diff --git a/y.md b/y.md\nnew file mode 100644\n--- /dev/null\n+++ b/y.md\n@@ -0,0 +1 @@\n+hello\n";
        let files = parse_diff(text);
        assert_eq!(files.len(), 2);
        assert_eq!((files[0].path.as_str(), files[0].new_file), ("x.rs", false));
        assert_eq!(files[0].removed, ["old"]);
        assert_eq!(files[0].added, ["new", "--- dashes"]);
        assert_eq!((files[1].path.as_str(), files[1].new_file), ("y.md", true));
    }
}
