//! A throwaway git repository for tests that run a check end to end.

use crate::git::Change;
use std::path::Path;
use std::process::Command;

pub const DECISIONS: &str = "docs/architecture/decisions";
pub const APPROVED: &str = "docs/architecture/approved-suppressions.toml";

/// A repository on a `work` branch cut from `main`, with one decision record.
pub struct Repo {
    dir: tempfile::TempDir,
}

impl Repo {
    /// `base` is committed to `main` before the `work` branch is cut.
    pub fn new(base: &[(&str, &str)]) -> Self {
        let repo = Self {
            dir: tempfile::tempdir().unwrap(),
        };
        repo.git(&["init", "--quiet", "--initial-branch=main"]);
        repo.write(APPROVED, "");
        repo.write(&format!("{DECISIONS}/0009-build-tooling.md"), "# 0009\n");
        for (path, text) in base {
            repo.write(path, text);
        }
        repo.commit("chore: base");
        repo.git(&["switch", "--quiet", "--create", "work"]);
        repo
    }

    pub fn root(&self) -> &Path {
        self.dir.path()
    }

    pub fn git(&self, args: &[&str]) {
        // Identity and signing are set here so the test does not depend on
        // the machine's git configuration.
        let status = Command::new("git")
            .current_dir(self.root())
            .args(["-c", "user.name=test", "-c", "user.email=test@example.com"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    pub fn write(&self, path: &str, text: &str) {
        let file = self.root().join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    pub fn remove(&self, path: &str) {
        std::fs::remove_file(self.root().join(path)).unwrap();
    }

    pub fn commit(&self, message: &str) {
        self.git(&["add", "--all"]);
        self.git(&["commit", "--quiet", "--message", message]);
    }

    pub fn change(&self) -> Change {
        Change::collect(self.root()).unwrap()
    }
}
