//! `cargo xtask commits`: every commit since `main` has a conventional
//! subject and a sign-off, and one an agent wrote names the agent and model
//! in a `Co-Authored-By` trailer.

use crate::git::{base, git};
use anyhow::Result;
use std::path::Path;

/// Conventional commit types this repository uses.
const TYPES: [&str; 11] = [
    "build", "chore", "ci", "docs", "feat", "fix", "perf", "refactor", "revert", "style", "test",
];

/// Email domains coding agents commit from.
const AGENT_DOMAINS: [&str; 2] = ["@anthropic.com", "@openai.com"];

/// One commit, as the check sees it.
#[derive(Debug, Default)]
pub struct Commit {
    pub id: String,
    /// Author and committer, each as `name <email>`.
    pub people: [String; 2],
    pub subject: String,
    /// Trailers git finds in the last paragraph, as `(key, value)`.
    pub trailers: Vec<(String, String)>,
}

/// Whether `subject` reads `type(scope)!: description`, scope and `!` optional.
fn conventional(subject: &str) -> bool {
    let Some((head, description)) = subject.split_once(": ") else {
        return false;
    };
    let head = head.strip_suffix('!').unwrap_or(head);
    let (kind, scope) = match head.split_once('(') {
        Some((kind, rest)) => (kind, rest.strip_suffix(')')),
        None => (head, Some("none")),
    };
    let scope_ok = scope.is_some_and(|s| !s.is_empty() && !s.contains(['(', ')', ' ']));
    TYPES.contains(&kind) && scope_ok && !description.trim().is_empty()
}

/// Whether `person`, written `name <email>`, is a coding agent's identity.
fn is_agent(person: &str) -> bool {
    let person = person.to_lowercase();
    person.contains("[bot]")
        || AGENT_DOMAINS
            .iter()
            .any(|d| person.contains(&format!("{d}>")))
}

/// What is wrong with one commit.
pub fn problems(commit: &Commit) -> Vec<String> {
    let has = |key: &str, accept: fn(&str) -> bool| {
        let mut trailers = commit.trailers.iter();
        trailers.any(|(k, v)| k.eq_ignore_ascii_case(key) && accept(v))
    };
    let mut found = Vec::new();
    if !conventional(&commit.subject) {
        found.push(format!(
            "subject is not a conventional commit (`type(scope): description`, type one of {}): {:?}",
            TYPES.join(", "),
            commit.subject
        ));
    }
    if !has("signed-off-by", |v| !v.trim().is_empty()) {
        found.push("no `Signed-off-by` trailer; commit with `git commit -s`".to_owned());
    }
    if commit.people.iter().any(|p| is_agent(p)) && !has("co-authored-by", is_agent) {
        found.push(
            "written by an agent but no `Co-Authored-By` trailer names the agent and model"
                .to_owned(),
        );
    }
    let short = commit.id.get(..12).unwrap_or(&commit.id);
    found.into_iter().map(|p| format!("{short}: {p}")).collect()
}

/// Parses `git log` output written with the format in `run`.
fn parse_log(text: &str) -> Vec<Commit> {
    text.split('\u{1e}')
        .filter_map(|record| {
            let mut fields = record.trim_start_matches('\n').split('\0');
            let id = fields.next().filter(|id| !id.is_empty())?.to_owned();
            let people = [fields.next()?.to_owned(), fields.next()?.to_owned()];
            let subject = fields.next()?.to_owned();
            let trailers = fields
                .next()?
                .lines()
                .filter_map(|line| line.split_once(':'))
                .map(|(k, v)| (k.trim().to_owned(), v.trim().to_owned()))
                .collect();
            Some(Commit {
                id,
                people,
                subject,
                trailers,
            })
        })
        .collect()
}

/// Runs the check over the commits since the base in the repository at `root`.
/// Merge commits are left out: GitHub writes them, not the contributor.
pub fn run(root: &Path) -> Result<Vec<String>> {
    let format = "--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%s%x00%(trailers:only,unfold)%x1e";
    let range = format!("{}..HEAD", base(root)?);
    let log = git(root, &["log", "--no-merges", format, &range])?;
    Ok(parse_log(&log).iter().flat_map(problems).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testrepo::Repo;

    const SIGNED: &str = "Signed-off-by: Test <test@example.com>";
    const AGENT: &str = "Co-Authored-By: Claude Code (claude-opus-5-5) <noreply@anthropic.com>";

    fn violations(repo: &Repo) -> Vec<String> {
        run(repo.root()).unwrap()
    }

    #[test]
    fn reads_conventional_subjects() {
        for good in [
            "feat: add x",
            "fix(xtask): y",
            "refactor!: z",
            "ci(lint)!: w",
        ] {
            assert!(conventional(good), "{good}");
        }
        for bad in [
            "add x",
            "Feat: add x",
            "feature: add x",
            "fix(): y",
            "fix(a b): y",
            "fix:y",
            "fix: ",
            "fixup! feat: add x",
            "Merge branch 'main'",
        ] {
            assert!(!conventional(bad), "{bad}");
        }
    }

    #[test]
    fn a_clean_history_passes() {
        let repo = Repo::new(&[]);
        repo.write("a.rs", "fn a() {}\n");
        repo.commit(&format!("feat(xtask): add a\n\nBody.\n\n{SIGNED}"));
        repo.write("a.rs", "fn b() {}\n");
        repo.git(&[
            "commit",
            "--quiet",
            "--all",
            "--author",
            "claude[bot] <1+claude[bot]@users.noreply.github.com>",
            "--message",
            &format!("fix: b\n\n{AGENT}\n{SIGNED}"),
        ]);
        assert_eq!(violations(&repo), Vec::<String>::new());
    }

    #[test]
    fn each_broken_rule_fails() {
        let repo = Repo::new(&[]);
        repo.write("a.rs", "fn a() {}\n");
        repo.commit("added a");
        repo.write("a.rs", "fn b() {}\n");
        repo.commit(&format!(
            "fix: b\n\n{SIGNED} is not a trailer here.\n\nMore text."
        ));
        repo.write("a.rs", "fn c() {}\n");
        repo.git(&[
            "commit",
            "--quiet",
            "--all",
            "--author",
            "Claude <noreply@anthropic.com>",
            "--message",
            &format!("fix: c\n\nCo-Authored-By: Test <test@example.com>\n{SIGNED}"),
        ]);
        let found = violations(&repo);
        let count = |needle: &str| found.iter().filter(|v| v.contains(needle)).count();
        assert_eq!(count("not a conventional commit"), 1, "{found:?}");
        assert_eq!(count("no `Signed-off-by`"), 2, "{found:?}");
        assert_eq!(count("written by an agent"), 1, "{found:?}");
        assert_eq!(found.len(), 4, "{found:?}");
    }

    #[test]
    fn a_bot_author_or_an_agent_committer_needs_the_trailer() {
        let repo = Repo::new(&[]);
        repo.git(&[
            "commit",
            "--quiet",
            "--allow-empty",
            "--author",
            "helper[bot] <1+helper[bot]@users.noreply.github.com>",
            "--message",
            &format!("fix: a\n\n{SIGNED}"),
        ]);
        repo.git(&[
            "-c",
            "user.name=Claude",
            "-c",
            "user.email=noreply@anthropic.com",
            "commit",
            "--quiet",
            "--allow-empty",
            "--author",
            "Person <person@example.com>",
            "--message",
            &format!("fix: b\n\n{SIGNED}"),
        ]);
        let found = violations(&repo);
        let agent = found.iter().filter(|v| v.contains("written by an agent"));
        assert_eq!(agent.count(), 2, "{found:?}");
        assert_eq!(found.len(), 2, "{found:?}");
    }

    #[test]
    fn merge_commits_are_left_out() {
        let repo = Repo::new(&[]);
        repo.git(&["switch", "--quiet", "--create", "side"]);
        repo.write("b.rs", "fn b() {}\n");
        repo.commit(&format!("feat: b\n\n{SIGNED}"));
        repo.git(&["switch", "--quiet", "work"]);
        repo.git(&["merge", "--quiet", "--no-ff", "--no-edit", "side"]);
        assert_eq!(violations(&repo), Vec::<String>::new());
    }
}
