//! `cargo xtask diff`: new suppressions, removed or skipped tests, more than
//! one component, and the size cap, all against `main`.

use crate::git::{Change, FileDiff};
use crate::{read_toml, scan};
use anyhow::{Context as _, Result};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use toml::{Table, Value};

/// Changed lines allowed in one pull request, lock and generated files excluded.
pub const SIZE_CAP: usize = 600;

/// Source files the suppression and test rules look at.
const CODE: [&str; 10] = [
    ".rs", ".ts", ".js", ".svelte", ".tsx", ".jsx", ".mts", ".cts", ".mjs", ".cjs",
];

/// An approved suppression: the file and the one rule it names. Each entry
/// covers a single occurrence of that rule in that file.
#[derive(Debug)]
pub struct Approved {
    pub file: String,
    pub rule: String,
}

fn tally(items: Vec<String>) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    for item in items {
        *counts.entry(item).or_default() += 1;
    }
    counts
}

/// Rules a file suppresses more often than before and than the approved list covers.
fn new_suppressions(file: &FileDiff, approved: &[Approved]) -> Vec<String> {
    let path = file.path.as_str();
    let before = tally(scan::suppressions(path, &file.before));
    let mut violations = Vec::new();
    for (rule, count) in tally(scan::suppressions(path, &file.after)) {
        let covered = approved
            .iter()
            .filter(|a| a.file == path && a.rule == rule)
            .count();
        if count > before.get(&rule).copied().unwrap_or(0) && count > covered {
            violations.push(format!(
                "{path}: new lint suppression not in approved-suppressions.toml: `{rule}`"
            ));
        }
    }
    violations
}

/// Takes one `item` out of `pool`, if one is left.
fn take(pool: &mut BTreeMap<String, usize>, item: &str) -> bool {
    let left = pool.get_mut(item).filter(|left| **left > 0);
    left.map(|left| *left -= 1).is_some()
}

/// Skips that are in the change's files now and were not there before. A
/// skip is matched within its own file first. One in another file covers it
/// only if the test that one was on has left its file, so a skipped test can
/// move, but a skip taken off one test cannot stand in for a skip put on
/// another test of the same name.
fn new_skips(files: &[&FileDiff]) -> Vec<String> {
    let mut moved = BTreeMap::new();
    let mut new = Vec::new();
    for file in files {
        let path = file.path.as_str();
        let mut before = scan::skipped(path, &file.before);
        for (skip, _) in scan::skipped(path, &file.after) {
            match before.iter().position(|(old, _)| *old == skip) {
                Some(at) => drop(before.swap_remove(at)),
                None => new.push((path, skip)),
            }
        }
        for (skip, test) in before {
            if !scan::has_test(path, &file.after, &test) {
                *moved.entry(skip).or_default() += 1;
            }
        }
    }
    new.retain(|(_, skip)| !take(&mut moved, skip));
    let message = |(path, skip)| format!("{path}: skipped test: `{skip}`");
    new.into_iter().map(message).collect()
}

/// Tests that were in the change's files before and are in none of them now.
/// Matching by name across the whole change lets a test move between files,
/// but an unrelated new test cannot stand in for a removed one.
fn removed_tests(files: &[&FileDiff]) -> Vec<String> {
    let now = files.iter().flat_map(|f| scan::tests(&f.path, &f.after));
    let mut now = tally(now.collect());
    let mut violations = Vec::new();
    for file in files {
        for name in scan::tests(&file.path, &file.before) {
            if !take(&mut now, &name) {
                violations.push(format!("{}: test removed: `{name}`", file.path));
            }
        }
    }
    violations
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
    let code: Vec<&FileDiff> = files
        .iter()
        .filter(|f| CODE.iter().any(|ext| f.path.ends_with(ext)))
        .collect();
    let mut violations = Vec::new();
    for file in &code {
        violations.extend(new_suppressions(file, approved));
    }
    violations.extend(new_skips(&code));
    violations.extend(removed_tests(&code));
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

/// Reads the approved list. An entry without a file or a rule is an error:
/// read as empty, it would match every suppression.
fn approvals(list: &Table) -> Result<Vec<Approved>> {
    let entries = list
        .get("suppression")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut approved = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let text = |key: &str| {
            let value = entry.get(key).and_then(Value::as_str).map(str::trim);
            value
                .filter(|value| !value.is_empty())
                .map(str::to_owned)
                .with_context(|| {
                    let number = index + 1;
                    format!("approved-suppressions.toml: entry {number} needs a non-empty `{key}`")
                })
        };
        approved.push(Approved {
            file: text("file")?,
            rule: text("rule")?,
        });
    }
    Ok(approved)
}

/// Runs the check over `change` in the repository at `root`.
pub fn run(root: &Path, change: &Change) -> Result<Vec<String>> {
    let list = read_toml(&root.join("docs/architecture/approved-suppressions.toml"))?;
    Ok(check(&change.files, &approvals(&list)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scan::tests::attr;
    use crate::testrepo::{APPROVED, Repo};

    fn file(path: &str, before: &str, after: &str) -> FileDiff {
        FileDiff {
            path: path.to_owned(),
            added: after.lines().map(str::to_owned).collect(),
            before: before.to_owned(),
            after: after.to_owned(),
            ..FileDiff::default()
        }
    }

    fn approved(file: &str, rule: &str) -> Approved {
        Approved {
            file: file.to_owned(),
            rule: rule.to_owned(),
        }
    }

    fn rust_test(name: &str) -> String {
        format!("{}\nfn {name}() {{}}\n", attr("test"))
    }

    const A_RS: &str = "crates/app/src/a.rs";

    #[test]
    fn a_clean_change_passes() {
        let kept = attr("allow(dead_code, reason = \"x\")");
        let files = [
            file(
                "crates/domain/src/run.rs",
                &format!("{kept}\n{}", rust_test("one")),
                &format!("{kept}\nfn a() {{}}\n{}", rust_test("one")),
            ),
            file(A_RS, "", "pub fn b() { x.iter().skip(1); }"),
            file("docs/notes.md", "", &attr("allow(x)")),
            file("Cargo.toml", "", "[workspace]"),
        ];
        assert_eq!(check(&files, &[]), Vec::<String>::new());
        assert!(check(&[], &[]).is_empty());
    }

    #[test]
    fn suppressions_need_approval() {
        let line = attr("allow(clippy::too_many_lines, reason = \"x\")");
        let files = [
            file(A_RS, "", &line),
            file("web/src/a.ts", "", "// @ts-ignore"),
        ];
        assert_eq!(check(&files, &[]).len(), 2);
        let list = [approved(A_RS, "clippy::too_many_lines")];
        assert_eq!(check(&files[..1], &list), Vec::<String>::new());
    }

    #[test]
    fn jscpd_ignore_markers_need_approval() {
        let [start, end] = ["start", "end"].map(|m| format!("jscpd:ignore-{m}"));
        let wrapped = format!("// {start}\nfn a() {{}}\n/* {end} */\n");
        let files = [
            file(A_RS, "", &wrapped),
            file("web/src/a.ts", "", &format!("// {start}\nconst a = 1;\n")),
            file(
                "web/src/b.svelte",
                "",
                &format!("<script>\n// {start}\n</script>\n"),
            ),
        ];
        let found = check(&files, &[]);
        assert_eq!(found.len(), 4, "{found:?}");
        let list = [approved(A_RS, &start), approved(A_RS, &end)];
        assert_eq!(check(&files[..1], &list), Vec::<String>::new());
        assert_eq!(
            check(&[file(A_RS, &wrapped, &wrapped)], &[]),
            Vec::<String>::new()
        );
    }

    #[test]
    fn an_approval_covers_one_rule_once() {
        let list = [approved(A_RS, "dead_code")];
        let two_rules = attr("allow(dead_code, clippy::unwrap_used, reason = \"x\")");
        assert_eq!(
            check(&[file(A_RS, "", &two_rules)], &list),
            [format!(
                "{A_RS}: new lint suppression not in approved-suppressions.toml: `clippy::unwrap_used`"
            )]
        );
        let one = attr("allow(dead_code, reason = \"x\")");
        let twice = format!("{one}\nfn a() {{}}\n{one}\nfn b() {{}}\n");
        assert_eq!(check(&[file(A_RS, "", &twice)], &list).len(), 1);
        assert_eq!(check(&[file(A_RS, &one, &twice)], &list).len(), 1);
    }

    #[test]
    fn a_suppression_spread_over_lines_is_read_whole() {
        let list = [approved(A_RS, "dead_code")];
        let short = attr("allow(\n    dead_code,\n    reason = \"x\"\n)");
        assert_eq!(
            check(&[file(A_RS, "", &short)], &list),
            Vec::<String>::new()
        );
        let longer = attr("allow(\n    dead_code,\n    unused,\n    reason = \"x\"\n)");
        assert_eq!(check(&[file(A_RS, &short, &longer)], &list).len(), 1);
    }

    #[test]
    fn cfg_attr_hides_neither_a_suppression_nor_an_ignored_test() {
        let allow = attr("cfg_attr(all(), allow(dead_code, reason = \"x\"))");
        assert_eq!(check(&[file(A_RS, "", &allow)], &[]).len(), 1);
        let test = rust_test("one");
        let ignored = format!("{}\n{test}", attr("cfg_attr(all(), ignore)"));
        assert_eq!(
            check(&[file(A_RS, &test, &ignored)], &[]),
            [format!("{A_RS}: skipped test: `one`")]
        );
    }

    #[test]
    fn module_script_extensions_are_checked() {
        for ext in ["mts", "cts", "mjs", "cjs"] {
            let files = [file(&format!("web/src/a.{ext}"), "", "// @ts-ignore")];
            assert_eq!(check(&files, &[]).len(), 1, "{ext}");
        }
    }

    #[test]
    fn skipped_tests_fail_and_exit_calls_do_not() {
        let ignored = format!("{}\n{}", attr("ignore"), rust_test("one"));
        let skipped = [
            file(A_RS, &rust_test("one"), &ignored),
            file("web/src/a.test.ts", "", "it.skip.each([1])('x', () => {});"),
            file("web/src/b.test.ts", "", "test.skipIf(true)('x', () => {});"),
        ];
        assert_eq!(check(&skipped, &[]).len(), 3);
        let exits = [file("web/src/cli.ts", "", "process.exit(1);")];
        assert_eq!(check(&exits, &[]), Vec::<String>::new());
    }

    #[test]
    fn a_skip_that_moves_with_its_file_is_not_a_new_skip() {
        let ignored = format!("{}\n{}", attr("ignore"), rust_test("one"));
        let skipped = "it.skip('x', f);\ntest.skipIf(ci)('y', f);\n";
        let moved = |extra: &str| {
            [
                file(A_RS, &ignored, ""),
                file("crates/app/src/b.rs", "", &format!("{ignored}{extra}")),
                file("web/src/a.test.ts", skipped, ""),
                file("web/src/lib/a.test.ts", "", &format!("{skipped}{extra}")),
            ]
        };
        assert_eq!(check(&moved(""), &[]), Vec::<String>::new());
        assert_eq!(
            check(&moved("it.skip('x', f);\n"), &[]),
            ["web/src/lib/a.test.ts: skipped test: `it.skip 'x'`"]
        );
    }

    #[test]
    fn a_skip_taken_off_a_test_does_not_cover_one_in_another_file() {
        let ignored = format!("{}\n{}", attr("ignore"), rust_test("works"));
        let files = [
            file(A_RS, &ignored, &rust_test("works")),
            file("crates/app/src/b.rs", &rust_test("works"), &ignored),
            file("web/src/a.test.ts", "it.skip('x', f);\n", "it('x', f);\n"),
            file("web/src/b.test.ts", "", "it.skip('x', g);\n"),
        ];
        assert_eq!(
            check(&files, &[]),
            [
                "crates/app/src/b.rs: skipped test: `works`",
                "web/src/b.test.ts: skipped test: `it.skip 'x'`",
            ]
        );
        let moved = [
            file(
                A_RS,
                &format!("{ignored}{}", rust_test("stays")),
                &rust_test("stays"),
            ),
            file("crates/app/src/b.rs", "", &ignored),
            file(
                "web/src/a.test.ts",
                "it.skip('x', f);\nit('y', f);\n",
                "it('y', f);\n",
            ),
            file("web/src/b.test.ts", "", "it.skip('x', f);\n"),
        ];
        assert_eq!(check(&moved, &[]), Vec::<String>::new());
        let (once, twice) = ("it.skip('x', f);\n", "it.skip('x', f);\nit.skip('x', f);\n");
        let doubled = [file("web/src/a.test.ts", once, twice)];
        assert_eq!(check(&doubled, &[]).len(), 1);
    }

    #[test]
    fn moving_an_ignore_to_another_test_is_a_new_skip() {
        let (one, two) = (rust_test("one"), rust_test("two"));
        let ignore = attr("ignore = \"slow\"");
        let before = format!("{ignore}\n{one}{two}");
        let after = format!("{one}{ignore}\n{two}");
        assert_eq!(
            check(&[file(A_RS, &before, &after)], &[]),
            [format!("{A_RS}: skipped test: `two`")]
        );
        let reordered = format!("{two}{ignore}\n{one}");
        assert_eq!(
            check(&[file(A_RS, &before, &reordered)], &[]),
            Vec::<String>::new()
        );
    }

    #[test]
    fn a_skip_in_a_string_or_comment_is_not_a_skipped_test() {
        let text = "const example = \"it.skip('x', f)\";\n// xit('y', f)\n";
        let files = [file("web/src/docs.ts", "", text)];
        assert_eq!(check(&files, &[]), Vec::<String>::new());
    }

    #[test]
    fn a_changed_skip_condition_is_a_new_skip() {
        let path = "web/src/a.test.ts";
        let files = [file(
            path,
            "it.runIf(isCI)('x', f);\n",
            "it.runIf(false)('x', f);\n",
        )];
        assert_eq!(
            check(&files, &[]),
            [format!("{path}: skipped test: `it.runIf(false) 'x'`")]
        );
    }

    #[test]
    fn reflowing_a_skip_condition_is_not_a_new_skip() {
        let path = "web/src/a.test.ts";
        let before = "it.skipIf(win || ci || musl)('x', f);\n";
        let after = "describe('s', () => {\n  it.skipIf(\n    win ||\n      ci ||\n      musl,\n  )('x', f);\n});\n";
        assert_eq!(
            check(&[file(path, before, after)], &[]),
            Vec::<String>::new()
        );
    }

    #[test]
    fn inlining_a_type_argument_is_not_a_removal() {
        let path = "web/src/a.test.ts";
        let before = "it.each<Row>(rows)('p', f);\n";
        let after = "it.each<{ a: string; b: number }>(rows)('p', f);\n";
        assert_eq!(
            check(&[file(path, before, after)], &[]),
            Vec::<String>::new()
        );
        assert_eq!(
            check(&[file(path, after, "")], &[]),
            [format!("{path}: test removed: `'p'`")]
        );
    }

    #[test]
    fn a_regex_hides_neither_a_skip_nor_a_test() {
        let path = "web/src/a.test.ts";
        let test = "it('x', f);\n";
        let cleaned = format!("const u = s.replace(/\\/*$/, '');\n{test}");
        assert_eq!(
            check(&[file(path, test, &cleaned)], &[]),
            Vec::<String>::new()
        );
        let only = format!("{cleaned}it.only('y', f);\n");
        assert_eq!(check(&[file(path, &cleaned, &only)], &[]).len(), 1);
        for line in [
            "const r = i++ / b; // the ` char\n",
            "if (a) /`/.test(s);\n",
        ] {
            let above = format!("{line}{test}");
            assert_eq!(
                check(&[file(path, test, &above)], &[]),
                Vec::<String>::new(),
                "{line}"
            );
            let only = format!("{above}it.only('y', f);\n");
            assert_eq!(check(&[file(path, &above, &only)], &[]).len(), 1, "{line}");
        }
        let quoted = "if (enabled) /it.skip(foo)/.test(input);\n";
        assert_eq!(check(&[file(path, "", quoted)], &[]), Vec::<String>::new());
    }

    #[test]
    fn removing_a_helper_named_like_a_test_function_passes() {
        let helper = "export function test(value: string) {}\nif (test(input)) {}\n";
        let files = [file("web/src/validate.ts", helper, "")];
        assert_eq!(check(&files, &[]), Vec::<String>::new());
    }

    #[test]
    fn a_wrapped_script_test_is_not_replaced_by_another() {
        let wrapped = |title: &str| format!("test(\n  \"{title}\",\n  () => {{}},\n);\n");
        let path = "web/src/a.test.ts";
        let swapped = [file(
            path,
            &wrapped("validates_permissions"),
            &wrapped("smoke"),
        )];
        assert_eq!(
            check(&swapped, &[]),
            [format!("{path}: test removed: `\"validates_permissions\"`")]
        );
        let edited = [file(
            path,
            "it('x', () => {});\n",
            "it('x', async () => { run(); });\n",
        )];
        assert_eq!(check(&edited, &[]), Vec::<String>::new());
        let iterator = [file("web/src/a.ts", "it.next();\n", "")];
        assert_eq!(check(&iterator, &[]), Vec::<String>::new());
    }

    #[test]
    fn a_commented_out_rust_test_is_a_removed_test() {
        let test = rust_test("one");
        let commented: String = test.lines().map(|line| format!("// {line}\n")).collect();
        assert_eq!(
            check(&[file(A_RS, &test, &commented)], &[]),
            [format!("{A_RS}: test removed: `one`")]
        );
        let allow = attr("allow(dead_code, reason = \"x\")");
        let uncommented = [file(A_RS, &format!("// {allow}\n"), &format!("{allow}\n"))];
        assert_eq!(check(&uncommented, &[]).len(), 1);
    }

    #[test]
    fn a_new_test_does_not_stand_in_for_a_removed_one() {
        let swapped = [
            file(
                A_RS,
                &rust_test("validates_permissions"),
                &rust_test("smoke"),
            ),
            file("web/src/a.test.ts", "it('adds', f);\n", "it('other', f);\n"),
        ];
        assert_eq!(
            check(&swapped, &[]),
            [
                format!("{A_RS}: test removed: `validates_permissions`"),
                "web/src/a.test.ts: test removed: `'adds'`".to_owned(),
            ]
        );
        let moved = [
            file(A_RS, &rust_test("one"), ""),
            file("crates/app/src/b.rs", "", &rust_test("one")),
        ];
        assert_eq!(check(&moved, &[]), Vec::<String>::new());
    }

    #[test]
    fn more_than_one_component_fails() {
        let files = [
            file("plugins/forge-github/src/lib.rs", "", "a"),
            file("web/src/app.ts", "", "b"),
        ];
        assert_eq!(
            check(&files, &[]),
            ["touches more than one component: plugins/forge-github, web"]
        );
    }

    #[test]
    fn the_size_cap_is_inclusive_and_skips_generated_files() {
        let mut big = file("crates/domain/src/a.rs", "", &"x\n".repeat(SIZE_CAP));
        assert_eq!(check(std::slice::from_ref(&big), &[]), Vec::<String>::new());
        big.removed.push("y".to_owned());
        assert_eq!(
            check(std::slice::from_ref(&big), &[]),
            ["601 changed lines, over the cap of 600"]
        );
        big.generated = true;
        assert!(check(&[big], &[]).is_empty());
    }

    #[test]
    fn run_reads_the_change_and_the_approved_list() {
        let line = attr("allow(dead_code, reason = \"x\")");
        let repo = Repo::new(&[("crates/domain/src/a.rs", "fn a() {}\n")]);
        repo.write("crates/domain/src/a.rs", &format!("{line}\nfn a() {{}}\n"));
        repo.write(
            "crates/domain/src/new.rs",
            &format!("{line}\nfn b() {{}}\n"),
        );
        let violations = run(repo.root(), &repo.change()).unwrap();
        assert_eq!(violations.len(), 2, "{violations:?}");
        let entry = |file: &str| {
            format!("[[suppression]]\nfile = \"{file}\"\nrule = \"dead_code\"\nreason = \"x\"\n")
        };
        let list = entry("crates/domain/src/a.rs") + &entry("crates/domain/src/new.rs");
        repo.write(APPROVED, &list);
        assert_eq!(
            run(repo.root(), &repo.change()).unwrap(),
            Vec::<String>::new()
        );
    }

    #[test]
    fn run_counts_untracked_files_but_not_generated_ones() {
        let repo = Repo::new(&[]);
        repo.write("Cargo.lock", &"x\n".repeat(SIZE_CAP + 1));
        assert_eq!(
            run(repo.root(), &repo.change()).unwrap(),
            Vec::<String>::new()
        );
        repo.write("crates/domain/src/big.rs", &"x\n".repeat(SIZE_CAP + 1));
        assert_eq!(
            run(repo.root(), &repo.change()).unwrap(),
            ["601 changed lines, over the cap of 600"]
        );
    }

    #[test]
    fn an_approval_without_a_rule_is_an_error() {
        let repo = Repo::new(&[]);
        for entry in [
            "file = \"a.rs\"\nrul = \"x\"",
            "file = \"a.rs\"\nrule = \"\"",
            "rule = \"x\"",
        ] {
            repo.write(APPROVED, &format!("[[suppression]]\n{entry}\n"));
            let error = run(repo.root(), &repo.change()).unwrap_err();
            assert!(
                format!("{error:#}").contains("needs a non-empty"),
                "{entry}"
            );
        }
    }

    #[test]
    fn run_checks_files_with_non_ascii_names() {
        let repo = Repo::new(&[("web/src/é.ts", "export {};\n")]);
        repo.write("web/src/é.ts", "// @ts-ignore\nexport {};\n");
        assert_eq!(
            run(repo.root(), &repo.change()).unwrap(),
            ["web/src/é.ts: new lint suppression not in approved-suppressions.toml: `@ts-ignore`"]
        );
    }
}
