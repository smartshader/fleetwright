//! Finds lint suppressions, tests and skipped tests in source text.

use crate::lex::{self, Lang, Lexed};

const TS_DIRECTIVES: [&str; 3] = ["@ts-ignore", "@ts-expect-error", "@ts-nocheck"];
/// Directives that can name the rules they switch off.
const NAMED_DIRECTIVES: [&str; 2] = ["eslint-disable", "svelte-ignore"];
const TEST_FNS: [&str; 3] = ["it", "test", "describe"];
const SKIP_ALIASES: [&str; 3] = ["xit", "xtest", "xdescribe"];
/// What may sit between a test function and its call. Anything else, as in
/// `it.next()`, is not a test.
const MODIFIERS: [&str; 11] = [
    "each",
    "for",
    "concurrent",
    "sequential",
    "shuffle",
    "fails",
    "skip",
    "only",
    "todo",
    "skipIf",
    "runIf",
];
const SKIP_MODIFIERS: [&str; 5] = ["skip", "only", "todo", "skipIf", "runIf"];
/// Skip modifiers that take a condition, which is part of what they skip.
const CONDITIONAL: [&str; 2] = ["skipIf", "runIf"];

/// A Rust attribute, with any `cfg_attr` wrapper removed.
struct Attr {
    name: String,
    args: Vec<String>,
    /// Where the attribute ends in the source text.
    end: usize,
}

/// A call to a test function in TypeScript or JavaScript.
struct Call {
    name: String,
    modifiers: Vec<String>,
    /// The modifiers as written, with the condition of a `skipIf` or `runIf`.
    chain: String,
    /// The first argument of the call, as written: the test's title.
    title: String,
}

pub fn is_rust(path: &str) -> bool {
    path.ends_with(".rs")
}

/// The rules `text` suppresses, one item per occurrence.
pub fn suppressions(path: &str, text: &str) -> Vec<String> {
    let mut rules: Vec<String> = if is_rust(path) {
        attributes(&lex::code(text, Lang::Rust))
            .into_iter()
            .filter(|attr| attr.name == "allow" || attr.name == "expect")
            .flat_map(|attr| attr.args)
            .filter(|arg| !is_reason(arg))
            .collect()
    } else {
        let text = directive_text(path, text);
        text.lines().flat_map(comment_rules).collect()
    };
    rules.extend(jscpd_markers(text));
    rules
}

/// jscpd's ignore markers, which hide a block from the duplication check.
/// jscpd honours them in any comment form, so they are matched anywhere in
/// the text, strings included. Written in two parts so this file has none.
fn jscpd_markers(text: &str) -> Vec<String> {
    ["start", "end"]
        .iter()
        .map(|end| format!("jscpd:ignore-{end}"))
        .flat_map(|marker| vec![marker.clone(); text.matches(&marker).count()])
        .collect()
}

/// The tests in `text`: function names in Rust, titles elsewhere.
pub fn tests(path: &str, text: &str) -> Vec<String> {
    if !is_rust(path) {
        // Outside a test file `test(value)` is as likely a helper as a test,
        // so there only a call with a literal title counts.
        let anywhere = path.contains(".test.") || path.contains(".spec.");
        let tests = calls(text).into_iter().filter(|call| {
            let known = |m: &String| MODIFIERS.contains(&m.as_str());
            (call.name == "it" || call.name == "test")
                && call.modifiers.iter().all(known)
                && (anywhere || call.title.starts_with(['\'', '"', '`']))
        });
        return tests.map(|call| call.title).collect();
    }
    let code = lex::code(text, Lang::Rust);
    attributes(&code)
        .iter()
        .filter(|attr| attr.name == "test" || attr.name.ends_with("::test"))
        .filter_map(|attr| fn_after(&code, attr))
        .collect()
}

/// The name of the function `attr` is written on.
fn fn_after(code: &str, attr: &Attr) -> Option<String> {
    let (_, rest) = code.get(attr.end..)?.split_once("fn ")?;
    let name = rest.split(|c| !is_ident(c)).next()?;
    Some(name.to_owned())
}

/// The Rust tests `text` marks as ignored, by function name.
pub fn ignored(text: &str) -> Vec<String> {
    let code = lex::code(text, Lang::Rust);
    let attrs = attributes(&code).into_iter();
    attrs
        .filter(|attr| attr.name == "ignore")
        .map(|attr| fn_after(&code, &attr).unwrap_or_default())
        .collect()
}

/// The skipped tests in `text`, each as the skip and the test it is on. In
/// Rust both are the name of an ignored test. Elsewhere the skip is a test
/// call that skips, isolates or stubs, written as the call and its title,
/// and the test is the title.
pub fn skipped(path: &str, text: &str) -> Vec<(String, String)> {
    if is_rust(path) {
        let names = ignored(text).into_iter();
        return names.map(|name| (name.clone(), name)).collect();
    }
    let skips = calls(text).into_iter().filter(|call| {
        let skipping = |m: &String| SKIP_MODIFIERS.contains(&m.as_str());
        SKIP_ALIASES.contains(&call.name.as_str()) || call.modifiers.iter().any(skipping)
    });
    skips
        .map(|call| {
            let skip = format!("{}{} {}", call.name, call.chain, call.title);
            (skip, call.title)
        })
        .collect()
}

/// Whether `text` still holds the test a skip was on: a function of that
/// name in Rust, a test call with that title elsewhere.
pub fn has_test(path: &str, text: &str, test: &str) -> bool {
    if !is_rust(path) {
        return calls(text).iter().any(|call| call.title == test);
    }
    let code = lex::code(text, Lang::Rust);
    let mut names = code.split("fn ").skip(1);
    names.any(|rest| rest.split(|c| !is_ident(c)).next() == Some(test))
}

/// Every test call in `text`. Comments, strings and regexes are blanked
/// first, so a call that is only written about is not one.
fn calls(text: &str) -> Vec<Call> {
    let lexed = lex::split(text, Lang::Script);
    let code = lexed.code.as_str();
    let words = words(code).into_iter();
    words
        .filter(|(name, _)| TEST_FNS.contains(name) || SKIP_ALIASES.contains(name))
        .filter_map(|(name, rest)| {
            let at = code.len() - rest.len();
            let declared = code[..at - name.len()].trim_end().ends_with("function");
            call(&lexed, name, at).filter(|_| !declared)
        })
        .collect()
}

/// Reads the chain after a test function's name at `at`, as in
/// `.skip.each<Row>([1])('title', f)`. The last call in the chain takes the
/// title. Unknown names are kept: `describe.shuffle.skip` still skips.
/// Whitespace may sit between any two parts, as in `it.skip ('title', f)`.
fn call(lexed: &Lexed, name: &str, mut at: usize) -> Option<Call> {
    let (text, code) = (lexed.uncommented.as_str(), lexed.code.as_str());
    let mut modifiers: Vec<String> = Vec::new();
    let mut chain = String::new();
    let mut title = None;
    let mut condition_next = false;
    loop {
        at = code.len() - code[at..].trim_start().len();
        let rest = &code[at..];
        if let Some((modifier, len)) = link(rest) {
            chain.push('.');
            chain.push_str(modifier);
            modifiers.push(modifier.to_owned());
            condition_next = CONDITIONAL.contains(&modifier);
            at += len;
        } else if let Some(len) = type_arguments(rest) {
            at += len;
        } else if rest.starts_with('(') {
            let close = at + 1 + closing(&code[at + 1..], ')')?;
            let first = closing(&code[at + 1..close], ',').map_or(close, |comma| at + 1 + comma);
            if std::mem::take(&mut condition_next) {
                chain.push_str(&compact(&text[at..=close], &lexed.literal[at..=close]));
            }
            title = Some(text[at + 1..first].trim().to_owned());
            at = close + 1;
        } else if let Some(table) = rest.strip_prefix('`') {
            at += 2 + table.find('`')?;
        } else {
            break;
        }
    }
    Some(Call {
        name: name.to_owned(),
        modifiers,
        chain,
        title: title?,
    })
}

/// A `.name` link at the start of `rest`: the name and how much was read.
fn link(rest: &str) -> Option<(&str, usize)> {
    let after = rest.strip_prefix('.')?.trim_start();
    let len = after.find(|c| !is_ident(c)).unwrap_or(after.len());
    (len > 0).then(|| (&after[..len], rest.len() - after.len() + len))
}

/// `text` without whitespace or a comma before a closing bracket, so that
/// reformatting a condition does not make it a different one. The inside of
/// a literal, marked in `literal`, is kept as written: there a space counts.
fn compact(text: &str, literal: &[bool]) -> String {
    let mut out = String::new();
    for (at, c) in text.char_indices() {
        if literal[at] {
            out.push(c);
        } else if !c.is_whitespace() {
            if matches!(c, ')' | ']' | '}') && out.ends_with(',') {
                out.pop();
            }
            out.push(c);
        }
    }
    out
}

/// The length of the type arguments at the start of `rest`, as in `<Row>(`.
/// The rule: they run from `<` to the `>` that matches it, where the `>` of
/// an arrow closes nothing. A `;` outside an object type means the `<` was a
/// comparison, and so do `&&`, `||` and anything but a call or a template
/// after the `>`.
fn type_arguments(rest: &str) -> Option<usize> {
    if !rest.starts_with('<') {
        return None;
    }
    let (mut angles, mut braces) = (0usize, 0usize);
    let mut previous = ' ';
    for (at, c) in rest.char_indices() {
        match c {
            '<' => angles += 1,
            '>' if previous != '=' => angles = angles.saturating_sub(1),
            '{' => braces += 1,
            '}' => braces = braces.saturating_sub(1),
            ';' if braces == 0 => return None,
            '&' | '|' if previous == c => return None,
            _ => {}
        }
        if angles == 0 {
            let len = at + 1;
            let next = rest[len..].trim_start();
            return next.starts_with(['(', '`']).then_some(len);
        }
        previous = c;
    }
    None
}

fn is_ident(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// Each identifier that starts a name, with the text after it. Property
/// names are left out, so `process.exit(` does not yield `exit`.
fn words(text: &str) -> Vec<(&str, &str)> {
    let mut found = Vec::new();
    let mut previous = ' ';
    for (at, c) in text.char_indices() {
        if is_ident(c) && !is_ident(previous) && previous != '.' {
            let rest = &text[at..];
            let len = rest.find(|c| !is_ident(c)).unwrap_or(rest.len());
            found.push(rest.split_at(len));
        }
        previous = c;
    }
    found
}

/// The parts of a script file that can hold a directive: its comments. Markup
/// is not script, and a quote in its text would hide the comments after it,
/// so it is kept whole: all of a JSX file, and a Svelte file outside its
/// `<script>` blocks.
fn directive_text(path: &str, text: &str) -> String {
    if path.ends_with(".tsx") || path.ends_with(".jsx") {
        return text.to_owned();
    }
    if !path.ends_with(".svelte") {
        return lex::split(text, Lang::Script).comments;
    }
    let mut out = String::new();
    let mut rest = text;
    while let Some(open) = rest.find("<script") {
        let (markup, script) = rest.split_at(open);
        let (script, after) = script.split_at(script.find("</script").unwrap_or(script.len()));
        out.push_str(markup);
        out.push_str(&lex::split(script, Lang::Script).comments);
        rest = after;
    }
    out + rest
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

/// Every attribute in blanked Rust source, read to its closing bracket so
/// that one spread over several lines is seen whole.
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

/// Where the first `close` outside brackets is, in blanked source.
fn closing(text: &str, close: char) -> Option<usize> {
    let mut depth = 0usize;
    for (at, c) in text.char_indices() {
        match c {
            c if c == close && depth == 0 => return Some(at),
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    None
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Builds an attribute from its body.
    pub fn attr(body: &str) -> String {
        format!("#{}{body}]", '[')
    }

    fn skips(text: &str) -> Vec<String> {
        let skipped = skipped("a.ts", text).into_iter();
        skipped.map(|(skip, _)| skip).collect()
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
        assert_eq!(ignored(&attr("cfg_attr(all(), ignore)")).len(), 1);
        assert!(ignored(&attr("cfg_attr(test, derive(Debug))")).is_empty());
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
    fn a_directive_in_a_script_string_is_not_a_suppression() {
        let quoted = "const example = \"// @ts-ignore\";\nconst other = '/* eslint-disable */';\n\
                      const pattern = /@ts-nocheck/;\n";
        let block = format!("<script lang=\"ts\">\n{quoted}</script>\n<p>text</p>\n");
        for (path, text) in [("a.ts", quoted), ("a.mjs", quoted), ("a.svelte", &block)] {
            assert!(suppressions(path, text).is_empty(), "{path}");
            let real = format!("{text}// @ts-ignore\n");
            assert_eq!(suppressions(path, &real), ["@ts-ignore"], "{path}");
        }
        for (path, text) in [
            (
                "a.ts",
                "f('a'); /* @ts-ignore */ g(\"b\"); // eslint-disable-line no-alert",
            ),
            (
                "a.ts",
                "const s = `${\n  // @ts-ignore\n  a.b\n}`; // @ts-nocheck",
            ),
            (
                "a.svelte",
                "<p>don't</p> <!-- svelte-ignore a11y -->{/* @ts-ignore */ a}",
            ),
            (
                "a.svelte",
                "<script>\n  let a = '</p>'; // @ts-ignore\n</script>\n<p>it's</p>\n<!-- svelte-ignore a11y -->",
            ),
            (
                "a.tsx",
                "<p>don't</p> {/* @ts-ignore */ a} {/* eslint-disable-line a11y */}",
            ),
        ] {
            assert_eq!(suppressions(path, text).len(), 2, "{path}: {text}");
        }
    }

    #[test]
    fn comments_and_strings_hold_no_rust_attributes() {
        let allow = attr("allow(dead_code, reason = \"x\")");
        let test = format!("{}\nfn one() {{}}\n", attr("test"));
        let quiet = format!(
            "// {allow}\n/// Mentions {allow} in a doc comment.\nlet s = \"{}\";\n// {}\n// fn two() {{}}\n",
            attr("allow(unused)"),
            attr("test")
        );
        assert!(suppressions("a.rs", &quiet).is_empty());
        assert!(tests("a.rs", &quiet).is_empty());
        assert_eq!(tests("a.rs", &format!("{quiet}{test}")), ["one"]);
        let noted =
            attr("allow(\n    // isn't \"needed\n    dead_code, // why\n    reason = \"x\"\n)");
        assert_eq!(suppressions("a.rs", &noted), ["dead_code"]);
    }

    #[test]
    fn a_script_test_is_named_by_its_title_wherever_it_sits() {
        let text = "test(\n  \"validates_permissions\",\n  async () => {},\n);\n\
                    it.each([\n  [1, 2],\n])('adds %i', (a, b) => {});\n\
                    it.concurrent\n  .skipIf(ci)(`slow`, f);\ntest(name, f);\n";
        assert_eq!(
            tests("a.test.ts", text),
            ["\"validates_permissions\"", "'adds %i'", "`slow`", "name"]
        );
        let forms = "it.each`\n  a | b\n  ${1} | ${2}\n`('table', f);\ntest.for<Row>(rows)('typed', f);\n\
                     it.each<[n: number, f: (x: number) => void]>(rows)('arrow', f);\n";
        assert_eq!(tests("a.ts", forms), ["'table'", "'typed'", "'arrow'"]);
        assert_eq!(
            tests("a.ts", "it('x', async () => { expect(1).toBe(1); });"),
            ["'x'"]
        );
    }

    #[test]
    fn only_test_calls_are_script_tests() {
        for line in [
            "it.next();",
            "test.value = 1;",
            "const it = 3;",
            "// it('x', f)",
            "s = \"it('x', f)\";",
            "export function test(value: string) {}",
            "if (test(value)) {}",
            "const ok = /it('x', f)/.test(s);",
            "if (it < 3 && n > (2)) {}",
        ] {
            assert!(tests("a.ts", line).is_empty(), "{line}");
        }
        let helper = "function test(value: string) {}\nfunction it<T>(value: T) {}\nit.next();\n";
        assert!(tests("a.test.ts", helper).is_empty());
    }

    #[test]
    fn exit_calls_and_quoted_skips_are_not_skipped_tests() {
        for line in [
            "process.exit(1);",
            "exit(1)",
            "items.skip(1)",
            "it('x', f)",
            "const example = \"it.skip('x', f)\";",
            "const other = `xit('x', f)`;",
            "// it.skip('x', f)",
            "/* describe.only('x', f) */",
            "<!-- test.todo('x') -->",
            "const pattern = /it.skip(foo)/;",
            "function xit(value) {}",
        ] {
            assert!(skips(line).is_empty(), "{line}");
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
            "it.runIf(false)('x', f)",
            "  it.concurrent.skip('x', f)",
            "it.skip(\n  'x',\n  f,\n)",
            "xtest('x', f)",
            "describe.skip('x', f)",
            "it.only('x', f)",
            "test.skip.each`\n  a\n  ${1}\n`('x', f)",
            "describe.shuffle.only('x', f)",
            "describe.shuffle.skip('x', f)",
            "test.describe.skip('x', f)",
            "it.skip<Ctx>('x', f)",
            "it.skip.each<Row>(rows)('x', f)",
            "it.each<Row>(rows).skip('x', f)",
            "u.replace(/\\/*$/, ''); it.only('x', f) /* c */",
            "const re = /^https:\\/\\//; it.only('x', f)",
            "const tick = /`/g; it.only('x', f); const t = `y`;",
            "it.skip ('x', f)",
            "it.only ('y', f)",
            "it.skip\n  ('x', f)",
            "it . skip <Ctx> ('x', f)",
            "it.skip.each ([1]) ('x', f)",
            "test.skip.each `\n  a\n  ${1}\n` ('x', f)",
            "it.skip /* why */ ('x', f)",
        ] {
            assert_eq!(skips(line).len(), 1, "{line}");
        }
        assert_eq!(skips("it.skip.each([1])('x', f)"), ["it.skip.each 'x'"]);
        assert_eq!(skips("it.skip.each ([1]) ('x', f)"), ["it.skip.each 'x'"]);
        assert_eq!(
            tests("a.ts", "it ('x', f);\ntest.each (rows) ('y', f);"),
            ["'x'", "'y'"]
        );
    }

    #[test]
    fn reformatting_a_skip_condition_does_not_change_it() {
        let one_line = skips("it.skipIf(win || ci || musl)('x', f)");
        assert_eq!(one_line, ["it.skipIf(win||ci||musl) 'x'"]);
        for text in [
            "it.skipIf(\n  win ||\n    ci ||\n    musl,\n)('x', f)",
            "it.skipIf(win || /* linux only */ ci || musl)('x', f)",
            "it.skipIf(\n  // not on these\n  win || ci || musl,\n)(\n  // title\n  'x',\n  f,\n)",
        ] {
            assert_eq!(skips(text), one_line, "{text}");
        }
        assert_eq!(
            skips("it.skipIf(on([a, b,], { c, }))('x', f)"),
            skips("it.skipIf(on([a, b], { c }))('x', f)")
        );
        assert_ne!(
            skips("it.skipIf(os === 'win')('x', f)"),
            skips("it.skipIf(os === 'mac')('x', f)")
        );
        for (spaced, joined) in [
            ("os === 'win 32'", "os === 'win32'"),
            ("os === \"win 32\"", "os === \"win32\""),
            ("os === `win\n32`", "os === `win32`"),
            ("/win 32/.test(os)", "/win32/.test(os)"),
        ] {
            let skip = |condition: &str| skips(&format!("it.skipIf({condition})('x', f)"));
            assert_ne!(skip(spaced), skip(joined), "{spaced}");
            assert_eq!(skip(spaced), skip(&format!("\n  {spaced},\n")), "{spaced}");
        }
    }

    #[test]
    fn reads_type_arguments_up_to_their_closing_bracket() {
        for (args, title) in [
            ("<Row>", "'a'"),
            ("<{ a: string; b: number }>", "'b'"),
            (
                "<{\n  a: string;\n  b: { c: number; d: Array<string> };\n}>",
                "'c'",
            ),
            ("<Map<string, Array<number>>>", "'d'"),
            ("<[a: number, f: (x: number) => void]>", "'e'"),
            ("<{ f: (x: number) => Promise<void>; g: 'a;b' }>", "'f'"),
            ("<'x' | 'y', Row[]>", "'g'"),
        ] {
            let text = format!("it.each{args}(rows)({title}, f);\nit.skip{args}({title}, f);\n");
            assert_eq!(tests("a.ts", &text), [title, title], "{args}");
            assert_eq!(skips(&text).len(), 1, "{args}");
        }
        for text in [
            "it < 3; n > (2);",
            "if (it < 3 && n > 2) (f)();",
            "it<Row>;",
            "if (it < 3 && n > (2)) {}",
            "if (it < 3 || n > (2)) {}",
        ] {
            assert!(tests("a.test.ts", text).is_empty(), "{text}");
        }
    }

    #[test]
    fn a_skip_condition_is_part_of_the_skip() {
        assert_eq!(skips("it.runIf(isCI)('x', f)"), ["it.runIf(isCI) 'x'"]);
        assert_eq!(
            skips("test.skipIf(\n  os === 'win',\n)('x', f)"),
            ["test.skipIf(os==='win') 'x'"]
        );
    }
}
