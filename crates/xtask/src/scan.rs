//! Finds lint suppressions, tests and skipped tests in source text.

use std::str::CharIndices;

const TS_DIRECTIVES: [&str; 3] = ["@ts-ignore", "@ts-expect-error", "@ts-nocheck"];
/// Directives that can name the rules they switch off.
const NAMED_DIRECTIVES: [&str; 2] = ["eslint-disable", "svelte-ignore"];
const TEST_FNS: [&str; 3] = ["it", "test", "describe"];
const SKIP_ALIASES: [&str; 3] = ["xit", "xtest", "xdescribe"];
const SKIP_MODIFIERS: [&str; 4] = ["skip", "only", "todo", "skipIf"];

/// A Rust attribute, with any `cfg_attr` wrapper removed.
struct Attr {
    name: String,
    args: Vec<String>,
    /// Where the attribute ends in the source text.
    end: usize,
}

pub fn is_rust(path: &str) -> bool {
    path.ends_with(".rs")
}

/// The rules `text` suppresses, one item per occurrence.
pub fn suppressions(path: &str, text: &str) -> Vec<String> {
    if !is_rust(path) {
        return text.lines().flat_map(comment_rules).collect();
    }
    attributes(text)
        .into_iter()
        .filter(|attr| attr.name == "allow" || attr.name == "expect")
        .flat_map(|attr| attr.args)
        .filter(|arg| !is_reason(arg))
        .collect()
}

/// The tests in `text`: function names in Rust, the opening line elsewhere.
pub fn tests(path: &str, text: &str) -> Vec<String> {
    if !is_rust(path) {
        let opens_test = |line: &&str| {
            words(line).first().is_some_and(|(word, rest)| {
                ["it", "test"].contains(word) && rest.starts_with(['(', '.'])
            })
        };
        let lines = text.lines().map(str::trim).filter(opens_test);
        return lines.map(str::to_owned).collect();
    }
    attributes(text)
        .iter()
        .filter(|attr| attr.name == "test" || attr.name.ends_with("::test"))
        .filter_map(|attr| {
            let (_, rest) = text.get(attr.end..)?.split_once("fn ")?;
            let name = rest.split(|c| !is_ident(c)).next()?;
            Some(name.to_owned())
        })
        .collect()
}

/// How many Rust tests `text` marks as ignored.
pub fn ignored(text: &str) -> usize {
    let attrs = attributes(text);
    attrs.iter().filter(|attr| attr.name == "ignore").count()
}

/// Whether a TypeScript or JavaScript line skips, isolates or stubs a test.
pub fn skips_test(line: &str) -> bool {
    words(line).iter().any(|(word, rest)| {
        (SKIP_ALIASES.contains(word) && rest.starts_with(['(', '.']))
            || (TEST_FNS.contains(word)
                && modifiers(rest).iter().any(|m| SKIP_MODIFIERS.contains(m)))
    })
}

fn is_ident(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// Each identifier that starts a name, with the text after it. Property
/// names are left out, so `process.exit(` does not yield `exit`.
fn words(line: &str) -> Vec<(&str, &str)> {
    let mut found = Vec::new();
    let mut previous = ' ';
    for (at, c) in line.char_indices() {
        if is_ident(c) && !is_ident(previous) && previous != '.' {
            let rest = &line[at..];
            let len = rest.find(|c| !is_ident(c)).unwrap_or(rest.len());
            found.push(rest.split_at(len));
        }
        previous = c;
    }
    found
}

/// The `.name` chain at the start of `rest`, as in `.skip.each(`.
fn modifiers(mut rest: &str) -> Vec<&str> {
    let mut found = Vec::new();
    while let Some(after) = rest.strip_prefix('.') {
        let len = after.find(|c| !is_ident(c)).unwrap_or(after.len());
        found.push(&after[..len]);
        rest = &after[len..];
    }
    found
}

/// The rules one line of TypeScript, JavaScript or Svelte suppresses.
fn comment_rules(line: &str) -> Vec<String> {
    let mut rules: Vec<String> = TS_DIRECTIVES
        .iter()
        .filter(|directive| line.contains(*directive))
        .map(|directive| (*directive).to_owned())
        .collect();
    for directive in NAMED_DIRECTIVES {
        let Some((_, rest)) = line.split_once(directive) else {
            continue;
        };
        let rest = ["-next-line", "-line"]
            .iter()
            .find_map(|suffix| rest.strip_prefix(suffix))
            .unwrap_or(rest);
        // `--` starts an ESLint reason and an HTML comment's end.
        let end = ["--", "*/"].iter().filter_map(|m| rest.find(m)).min();
        let names: Vec<String> = rest[..end.unwrap_or(rest.len())]
            .split([',', ' ', '\t'])
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .collect();
        if names.is_empty() {
            rules.push(directive.to_owned());
        }
        rules.extend(names);
    }
    rules
}

fn is_reason(arg: &str) -> bool {
    arg.strip_prefix("reason")
        .is_some_and(|rest| rest.trim_start().starts_with('='))
}

/// Every attribute in Rust source, read to its closing bracket so that one
/// spread over several lines is seen whole.
fn attributes(text: &str) -> Vec<Attr> {
    let mut found = Vec::new();
    for (hash, _) in text.match_indices('#') {
        let after = &text[hash + 1..];
        let body = after.strip_prefix('!').unwrap_or(after);
        let Some(body) = body.strip_prefix('[') else {
            continue;
        };
        if let Some(len) = closing(body, ']') {
            let end = text.len() - body.len() + len + 1;
            flatten(&body[..len], end, &mut found);
        }
    }
    found
}

/// Adds the attribute in `body`, or the ones a `cfg_attr` applies.
fn flatten(body: &str, end: usize, found: &mut Vec<Attr>) {
    let body = body.trim();
    let len = body
        .find(|c| !(is_ident(c) || c == ':'))
        .unwrap_or(body.len());
    let (name, rest) = body.split_at(len);
    let args = rest
        .trim_start()
        .strip_prefix('(')
        .and_then(|inner| Some(split_args(&inner[..closing(inner, ')')?])))
        .unwrap_or_default();
    if name == "cfg_attr" {
        for inner in args.iter().skip(1) {
            flatten(inner, end, found);
        }
    } else if !name.is_empty() {
        found.push(Attr {
            name: name.to_owned(),
            args,
            end,
        });
    }
}

fn split_args(mut text: &str) -> Vec<String> {
    let mut args = Vec::new();
    while let Some(comma) = closing(text, ',') {
        args.push(&text[..comma]);
        text = &text[comma + 1..];
    }
    args.push(text);
    args.iter()
        .map(|arg| arg.trim().to_owned())
        .filter(|arg| !arg.is_empty())
        .collect()
}

/// Where the first `close` outside brackets and string literals is.
fn closing(text: &str, close: char) -> Option<usize> {
    let mut depth = 0usize;
    let mut chars = text.char_indices();
    while let Some((at, c)) = chars.next() {
        match c {
            '"' => skip_string(&mut chars),
            c if c == close && depth == 0 => return Some(at),
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    None
}

fn skip_string(chars: &mut CharIndices) {
    while let Some((_, c)) = chars.next() {
        match c {
            '\\' => {
                chars.next();
            }
            '"' => return,
            _ => {}
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Builds an attribute from its body, so this file holds no literal one
    /// for the check to find when it runs on itself.
    pub fn attr(body: &str) -> String {
        format!("#{}{body}]", '[')
    }

    #[test]
    fn reads_every_rule_of_an_attribute_spread_over_lines() {
        let text =
            attr("allow(\n    dead_code,\n    clippy::unwrap_used,\n    reason = \"a, b]\"\n)");
        assert_eq!(
            suppressions("a.rs", &text),
            ["dead_code", "clippy::unwrap_used"]
        );
        let inner = format!("#!{}", &attr("expect(unused)")[1..]);
        assert_eq!(suppressions("a.rs", &inner), ["unused"]);
    }

    #[test]
    fn looks_inside_cfg_attr() {
        let text = attr("cfg_attr(all(), allow(dead_code, reason = \"x\"))");
        assert_eq!(suppressions("a.rs", &text), ["dead_code"]);
        assert_eq!(ignored(&attr("cfg_attr(all(), ignore)")), 1);
        assert_eq!(ignored(&attr("cfg_attr(test, derive(Debug))")), 0);
    }

    #[test]
    fn names_rust_tests_by_function() {
        let text = format!(
            "{}\nfn one() {{}}\n{}\nasync fn two() {{}}\nfn helper() {{}}\n",
            attr("test"),
            attr("tokio::test")
        );
        assert_eq!(tests("a.rs", &text), ["one", "two"]);
    }

    #[test]
    fn reads_comment_directives_per_rule() {
        let rules = |line| suppressions("a.ts", line);
        assert_eq!(rules("// @ts-ignore"), ["@ts-ignore"]);
        assert_eq!(
            rules("// eslint-disable-next-line no-console, no-alert -- why"),
            ["no-console", "no-alert"]
        );
        assert_eq!(rules("/* eslint-disable */"), ["eslint-disable"]);
        assert_eq!(
            rules("<!-- svelte-ignore a11y_autofocus -->"),
            ["a11y_autofocus"]
        );
        assert!(rules("const x = 1;").is_empty());
    }

    #[test]
    fn exit_calls_are_not_skipped_tests() {
        for line in ["process.exit(1);", "exit(1)", "items.skip(1)", "it('x', f)"] {
            assert!(!skips_test(line), "{line}");
        }
    }

    #[test]
    fn finds_every_skip_form() {
        for line in [
            "it.skip('x', f)",
            "xit('x', f)",
            "xdescribe('x', f)",
            "describe.only('x', f)",
            "test.todo('x')",
            "it.skip.each([1])('x', f)",
            "test.skipIf(true)('x', f)",
            "  it.concurrent.skip('x', f)",
        ] {
            assert!(skips_test(line), "{line}");
        }
    }
}
