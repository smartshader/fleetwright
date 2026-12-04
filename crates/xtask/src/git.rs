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
    /// The file's text at the base; empty if it did not exist.
    pub before: String,
    /// The file's text now; empty if it was deleted.
    pub after: String,
}

/// Everything the diff-based checks need.
#[derive(Debug, Default)]
pub struct Change {
    pub files: Vec<FileDiff>,
    /// Messages of the commits since the base.
    pub messages: String,
}

/// Runs git in `root` and returns its output.
pub fn git(root: &Path, args: &[&str]) -> Result<String> {
    let output = Command::new("git")
        .current_dir(root)
        // Without this git octal-escapes non-ASCII paths in its output.
        .args(["-c", "core.quotepath=false"])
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

/// The commit the change starts from: the merge base of `HEAD` with `origin/main`, or with `main`.
pub fn base(root: &Path) -> Result<String> {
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
    Ok(git(root, &["merge-base", main, "HEAD"])?.trim().to_owned())
}

impl Change {
    /// Reads the change in the repository at `root`, including uncommitted and untracked files.
    pub fn collect(root: &Path) -> Result<Self> {
        let base = base(root)?;
        // The prefixes and drivers are pinned so the user's git configuration
        // cannot change what the parser sees.
        let mut files = parse_diff(&git(
            root,
            &[
                "diff",
                "--no-color",
                "--no-renames",
                "--unified=0",
                "--src-prefix=a/",
                "--dst-prefix=b/",
                "--no-ext-diff",
                "--no-textconv",
                &base,
            ],
        )?);
        for file in &mut files {
            if !file.new_file {
                file.before = git(root, &["show", &format!("{base}:{}", file.path)])?;
            }
            file.after = std::fs::read(root.join(&file.path))
                .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                .unwrap_or_default();
        }
        let untracked = git(root, &["ls-files", "-z", "--others", "--exclude-standard"])?;
        for path in untracked.split('\0').filter(|path| !path.is_empty()) {
            let bytes =
                std::fs::read(root.join(path)).with_context(|| format!("reading {path}"))?;
            let after = String::from_utf8_lossy(&bytes).into_owned();
            files.push(FileDiff {
                path: path.to_owned(),
                new_file: true,
                added: after.lines().map(str::to_owned).collect(),
                after,
                ..FileDiff::default()
            });
        }
        for file in &mut files {
            file.generated = is_generated(&file.path);
        }
        let messages = git(root, &["log", "--format=%B", &format!("{base}..HEAD")])?;
        Ok(Self { files, messages })
    }
}

/// Lock files and the store plugin's query cache. Decided by path alone: a
/// marker inside the file would let any file opt itself out of the size cap.
fn is_generated(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    LOCK_FILES.contains(&name) || path.split('/').any(|part| part == ".sqlx")
}

/// The path in a `diff --git` header written with `a/` and `b/` prefixes.
/// Both sides name the same path, so the first half of the header is enough.
fn header_path(rest: &str) -> String {
    if let Some(quoted) = rest.strip_prefix('"') {
        let path = unquote(quoted);
        return path.strip_prefix("a/").unwrap_or(&path).to_owned();
    }
    let half = rest.len().saturating_sub(1) / 2;
    rest.get(2..half).unwrap_or(rest).to_owned()
}

/// Decodes a path git wrote in C-style quotes, given the text after the opening quote.
fn unquote(quoted: &str) -> String {
    let mut bytes = Vec::new();
    let mut input = quoted.bytes();
    while let Some(byte) = input.next() {
        match byte {
            b'"' => break,
            b'\\' => match input.next() {
                Some(first @ b'0'..=b'7') => {
                    let digits = [Some(first), input.next(), input.next()];
                    let value = digits.into_iter().flatten().fold(0u8, |value, digit| {
                        value.wrapping_mul(8).wrapping_add(digit.wrapping_sub(b'0'))
                    });
                    bytes.push(value);
                }
                Some(letter) => bytes.push(match letter {
                    b'a' => 0x07,
                    b'b' => 0x08,
                    b'f' => 0x0c,
                    b'n' => b'\n',
                    b'r' => b'\r',
                    b't' => b'\t',
                    b'v' => 0x0b,
                    other => other,
                }),
                None => break,
            },
            _ => bytes.push(byte),
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Parses `git diff --unified=0` output into per-file changes.
pub fn parse_diff(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    let mut in_hunk = false;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            files.push(FileDiff {
                path: header_path(rest),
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
    use crate::testrepo::Repo;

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

    #[test]
    fn decodes_quoted_and_spaced_header_paths() {
        let text = "diff --git \"a/web/caf\\303\\251 \\\"x\\\".ts\" \"b/web/caf\\303\\251 \\\"x\\\".ts\"\n\
                    diff --git a/web/a b/c.ts b/web/a b/c.ts\n";
        let paths: Vec<String> = parse_diff(text).into_iter().map(|f| f.path).collect();
        assert_eq!(paths, ["web/café \"x\".ts", "web/a b/c.ts"]);
    }

    #[test]
    fn decodes_every_escape_git_writes_in_a_path() {
        let text =
            "diff --git \"a/x\\a\\b\\f\\n\\r\\t\\v\\\\.ts\" \"b/x\\a\\b\\f\\n\\r\\t\\v\\\\.ts\"\n";
        let paths: Vec<String> = parse_diff(text).into_iter().map(|f| f.path).collect();
        assert_eq!(paths, ["x\u{7}\u{8}\u{c}\n\r\t\u{b}\\.ts"]);
    }

    fn paths(repo: &Repo) -> Vec<String> {
        let mut paths: Vec<String> = repo.change().files.into_iter().map(|f| f.path).collect();
        paths.sort();
        paths
    }

    #[test]
    fn collects_non_ascii_paths_tracked_and_untracked() {
        let repo = Repo::new(&[("web/src/é.ts", "old\n")]);
        repo.write("web/src/é.ts", "new\n");
        repo.write("web/src/ü.ts", "fresh\n");
        assert_eq!(paths(&repo), ["web/src/é.ts", "web/src/ü.ts"]);
        let change = repo.change();
        let texts: Vec<(&str, &str)> = change
            .files
            .iter()
            .map(|f| (f.before.as_str(), f.after.as_str()))
            .collect();
        assert_eq!(texts, [("old\n", "new\n"), ("", "fresh\n")]);
    }

    #[test]
    fn collects_untracked_paths_git_would_quote() {
        let repo = Repo::new(&[]);
        repo.write("web/src/a\tb \"c\".ts", "fresh\n");
        assert_eq!(paths(&repo), ["web/src/a\tb \"c\".ts"]);
    }

    #[test]
    fn collects_plain_paths_whatever_prefix_git_is_configured_with() {
        for setting in ["diff.mnemonicPrefix", "diff.noprefix"] {
            let repo = Repo::new(&[("web/src/a.ts", "old\n")]);
            repo.git(&["config", setting, "true"]);
            repo.write("web/src/a.ts", "new\n");
            assert_eq!(paths(&repo), ["web/src/a.ts"], "{setting}");
        }
    }

    #[test]
    fn only_known_paths_count_as_generated() {
        let marked = format!("// @{}\nfn a() {{}}\n", "generated");
        let repo = Repo::new(&[("plugins/store-postgres/.sqlx/query-1.json", "{}\n")]);
        repo.write("crates/domain/src/a.rs", &marked);
        repo.write("Cargo.lock", "version = 4\n");
        repo.remove("plugins/store-postgres/.sqlx/query-1.json");
        let generated: Vec<(String, bool)> = {
            let mut files = repo.change().files;
            files.sort_by(|a, b| a.path.cmp(&b.path));
            files.into_iter().map(|f| (f.path, f.generated)).collect()
        };
        assert_eq!(
            generated,
            [
                ("Cargo.lock".to_owned(), true),
                ("crates/domain/src/a.rs".to_owned(), false),
                ("plugins/store-postgres/.sqlx/query-1.json".to_owned(), true),
            ]
        );
    }
}
