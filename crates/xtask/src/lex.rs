//! Blanks out comments and literals, so the scanners only see code.

/// The two syntaxes the scanners read. `Script` covers TypeScript,
/// JavaScript and Svelte.
#[derive(Clone, Copy, PartialEq)]
pub enum Lang {
    Rust,
    Script,
}

/// A source text taken apart. Offsets and line breaks stay where they were.
pub struct Lexed {
    /// The text with comments and the insides of literals replaced by spaces.
    pub code: String,
    /// The text with only its comments replaced by spaces.
    pub uncommented: String,
    /// The text with everything but its comments replaced by spaces. Template
    /// literals stay as well: a comment in a `${}` part of one is a comment.
    pub comments: String,
    /// Which bytes are inside a string, char, template or regex literal.
    pub literal: Vec<bool>,
}

/// `text` with every comment and the inside of every string and char literal
/// replaced by spaces.
pub fn code(text: &str, lang: Lang) -> String {
    split(text, lang).code
}

pub fn split(text: &str, lang: Lang) -> Lexed {
    let bytes = text.as_bytes();
    let mut code = bytes.to_vec();
    let mut uncommented = bytes.to_vec();
    let mut comments = bytes.to_vec();
    blank(&mut comments);
    let mut in_literal = vec![false; bytes.len()];
    let mut at = 0;
    while at < bytes.len() {
        let Some((from, to, next)) = literal(bytes, &code[..at], at, lang) else {
            at += 1;
            continue;
        };
        let span = from..to.min(bytes.len());
        blank(&mut code[span.clone()]);
        if from == at || bytes[at] == b'`' {
            comments[span.clone()].copy_from_slice(&bytes[span.clone()]);
        }
        // A comment is blanked from its first byte, a literal keeps its quotes.
        if from == at {
            blank(&mut uncommented[span]);
        } else {
            in_literal[span].fill(true);
        }
        at = next.max(at + 1);
    }
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
    Lexed {
        code: text(&code),
        uncommented: text(&uncommented),
        comments: text(&comments),
        literal: in_literal,
    }
}

fn blank(bytes: &mut [u8]) {
    for byte in bytes.iter_mut().filter(|byte| **byte != b'\n') {
        *byte = b' ';
    }
}

/// The comment or literal starting at `at`: the span to blank, and where to
/// go on. `seen` is the blanked text before it.
fn literal(bytes: &[u8], seen: &[u8], at: usize, lang: Lang) -> Option<(usize, usize, usize)> {
    let rest = &bytes[at..];
    if rest.starts_with(b"//") {
        let end = find(bytes, at, b"\n");
        return Some((at, end, end));
    }
    if rest.starts_with(b"/*") {
        let end = block_end(bytes, at, lang);
        return Some((at, end, end));
    }
    if lang == Lang::Script && rest.starts_with(b"<!--") {
        let end = find(bytes, at, b"-->") + 3;
        return Some((at, end, end));
    }
    match (*rest.first()?, lang) {
        (quote @ b'"', _) | (quote @ (b'\'' | b'`'), Lang::Script) => {
            let one_line = lang == Lang::Script && quote != b'`';
            let close = quoted_end(bytes, at + 1, quote, one_line);
            Some((at + 1, close, close + 1))
        }
        (b'/', Lang::Script) => regex(bytes, seen, at),
        (b'\'', Lang::Rust) => char_literal(bytes, at),
        (b'r', Lang::Rust) => raw_string(bytes, at),
        _ => None,
    }
}

fn find(bytes: &[u8], from: usize, needle: &[u8]) -> usize {
    let rest = bytes.get(from..).unwrap_or_default();
    let found = rest.windows(needle.len()).position(|w| w == needle);
    found.map_or(bytes.len(), |at| from + at)
}

/// Where the block comment opening at `at` ends. Rust's can nest.
fn block_end(bytes: &[u8], at: usize, lang: Lang) -> usize {
    let mut depth = 0usize;
    let mut at = at;
    while at < bytes.len() {
        let rest = &bytes[at..];
        if rest.starts_with(b"/*") && (depth == 0 || lang == Lang::Rust) {
            depth += 1;
            at += 2;
        } else if rest.starts_with(b"*/") {
            depth = depth.saturating_sub(1);
            at += 2;
            if depth == 0 {
                return at;
            }
        } else {
            at += 1;
        }
    }
    bytes.len()
}

/// Where the literal whose inside starts at `from` closes.
fn quoted_end(bytes: &[u8], from: usize, quote: u8, one_line: bool) -> usize {
    let mut at = from;
    while at < bytes.len() {
        match bytes[at] {
            b'\\' => at += 1,
            byte if byte == quote => return at,
            b'\n' if one_line => return at,
            _ => {}
        }
        at += 1;
    }
    bytes.len()
}

/// Words a regex can follow; after any other name a slash divides.
const BEFORE_REGEX: [&[u8]; 13] = [
    b"return", b"typeof", b"case", b"in", b"of", b"delete", b"void", b"throw", b"new", b"else",
    b"do", b"yield", b"await",
];
/// Statements whose bracketed head is followed by a statement, not an operator.
const BEFORE_HEAD: [&[u8]; 4] = [b"if", b"while", b"for", b"with"];

fn in_name(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'$' || byte >= 0x80
}

/// The name `bytes` ends with, and what comes before it.
fn last_word(bytes: &[u8]) -> (&[u8], &[u8]) {
    let bytes = bytes.trim_ascii_end();
    let start = bytes
        .iter()
        .rposition(|b| !in_name(*b))
        .map_or(0, |at| at + 1);
    let (head, word) = bytes.split_at(start);
    (word, head)
}

/// Whether the name that `head` runs up to is a property, as in `list.with`.
fn is_property(head: &[u8]) -> bool {
    matches!(head.trim_ascii_end().last(), Some(b'.' | b'#'))
}

/// Whether `before` ends with the keyword of a statement head, as in `if (`
/// or `for await (`. A method of that name, as in `list.with(`, is a call.
fn opens_head(before: &[u8]) -> bool {
    let (word, head) = last_word(before);
    if word == b"await" && !is_property(head) {
        let (word, head) = last_word(head);
        return word == b"for" && !is_property(head);
    }
    BEFORE_HEAD.contains(&word) && !is_property(head)
}

/// What comes before the bracket that the `)` after `head` closes.
fn before_group(head: &[u8]) -> &[u8] {
    let mut depth = 1usize;
    for (at, byte) in head.iter().enumerate().rev() {
        match byte {
            b')' => depth += 1,
            b'(' => depth -= 1,
            _ => {}
        }
        if depth == 0 {
            return &head[..at];
        }
    }
    &[]
}

/// Whether the blanked code in `before` ends a value, so that a slash after
/// it divides. The rule, by the last thing before the slash:
/// - a name or number divides, except a keyword such as `return` that is not
///   a property;
/// - `)` divides, except when it closes the head of `if`, `while`, `for`,
///   `for await` or `with`, and that word is not a method's name;
/// - `]`, `}`, a closing quote and `<` (a closing tag) divide;
/// - `++` and `--` divide, as does a `!` written straight after a value;
/// - anything else, an operator or an opening bracket, is followed by a regex.
///
/// `}` cannot be told apart without a parser: it also ends a block, after
/// which a statement may start with a regex. Division is chosen because
/// `/>` and object literals are far more common there.
fn ends_value(before: &[u8]) -> bool {
    let before = before.trim_ascii_end();
    let Some((&last, head)) = before.split_last() else {
        return false;
    };
    match last {
        b')' => !opens_head(before_group(head)),
        b']' | b'}' | b'<' | b'\'' | b'"' | b'`' => true,
        b'+' | b'-' => head.last() == Some(&last),
        b'!' => head
            .last()
            .is_some_and(|b| in_name(*b) || matches!(b, b')' | b']')),
        _ if in_name(last) => {
            let (word, head) = last_word(before);
            !BEFORE_REGEX.contains(&word) || is_property(head)
        }
        _ => false,
    }
}

/// A regex literal whose opening slash is at `at`, or nothing if the slash
/// divides. Read whole, so a `//`, `/*`, quote or backtick inside one does
/// not start a comment or a string.
fn regex(bytes: &[u8], seen: &[u8], at: usize) -> Option<(usize, usize, usize)> {
    // Svelte closes a block with `{/if}`, which is not a regex either.
    let rest = &bytes[at + 1..];
    let name = rest.iter().take_while(|b| b.is_ascii_lowercase()).count();
    let closes_block = seen.last() == Some(&b'{') && rest.get(name) == Some(&b'}');
    if ends_value(seen) || closes_block {
        return None;
    }
    let mut in_class = false;
    let mut end = at + 1;
    while end < bytes.len() {
        match bytes[end] {
            b'\\' => end += 1,
            b'\n' => return None,
            b'[' => in_class = true,
            b']' => in_class = false,
            // A regex is never followed by a comment's second character, so
            // this slash starts a comment and the first one divided.
            b'/' if !in_class && matches!(bytes.get(end + 1), Some(b'/' | b'*')) => return None,
            b'/' if !in_class => return Some((at + 1, end, end + 1)),
            _ => {}
        }
        end += 1;
    }
    None
}

/// A Rust char literal at `at`, or nothing if the quote starts a lifetime.
fn char_literal(bytes: &[u8], at: usize) -> Option<(usize, usize, usize)> {
    let close = match *bytes.get(at + 1)? {
        b'\\' => quoted_end(bytes, at + 1, b'\'', true),
        0..=0x7f => at + 2,
        0x80..=0xdf => at + 3,
        0xe0..=0xef => at + 4,
        _ => at + 5,
    };
    (bytes.get(close) == Some(&b'\'')).then_some((at + 1, close, close + 1))
}

/// A Rust raw string whose `r` is at `at`.
fn raw_string(bytes: &[u8], at: usize) -> Option<(usize, usize, usize)> {
    let before = at.checked_sub(1).map(|at| bytes[at]);
    let hashes = bytes[at + 1..].iter().take_while(|b| **b == b'#').count();
    let open = at + 1 + hashes;
    if before.is_some_and(|byte| in_name(byte) && byte != b'b') || bytes.get(open) != Some(&b'"') {
        return None;
    }
    let mut end = vec![b'"'];
    end.resize(hashes + 1, b'#');
    let close = find(bytes, open + 1, &end);
    Some((open + 1, close, close + end.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blanks_rust_comments_and_literals_but_not_lifetimes() {
        let text = "a // x\nb /* y /* z */ w */ c \"s\\\"t\" 'q' '\\n' '\"' r#\"raw \" r\"# fn f<'a>(x: &'a str)";
        let want = "a     \nb                   c \"    \" ' ' '  ' ' ' r#\"       \"# fn f<'a>(x: &'a str)";
        assert_eq!(code(text, Lang::Rust), want);
    }

    #[test]
    fn blanks_script_comments_strings_and_templates() {
        let text = "a // x\nb /* y */ 'it\\'s' \"d\" `t\n${u}` <!-- h --> c";
        let want = "a     \nb         '     ' \" \" ` \n    `            c";
        assert_eq!(code(text, Lang::Script), want);
    }

    #[test]
    fn reads_a_regex_whole_and_leaves_division_alone() {
        for (text, want) in [
            ("u.replace(/\\/*$/, '') it", "u.replace(/    /, '') it"),
            ("x = /^https:\\/\\// it", "x = /           / it"),
            ("x = /`/g; it", "x = / /g; it"),
            ("x = /[/*]/; it", "x = /    /; it"),
            ("return /'/; it", "return / /; it"),
            ("p = /it.skip(foo)/;", "p = /            /;"),
            ("a / b / c; n) / 2 / it", "a / b / c; n) / 2 / it"),
            ("'s' / 2 / it; </p> it </p>", "' ' / 2 / it; </p> it </p>"),
        ] {
            assert_eq!(code(text, Lang::Script), want);
        }
    }

    #[test]
    fn a_slash_after_a_value_divides() {
        for (text, want) in [
            ("a = b / c / it", "a = b / c / it"),
            ("a = f(x) / 2 / it", "a = f(x) / 2 / it"),
            ("a = list[0] / 2 / it", "a = list[0] / 2 / it"),
            ("a = { n: 1 } / 2 / it", "a = { n: 1 } / 2 / it"),
            ("a = 10 / 2 / it", "a = 10 / 2 / it"),
            ("a = i++ / b / it", "a = i++ / b / it"),
            ("a = i-- / b / it", "a = i-- / b / it"),
            ("a = of / 2; // ` it", "a = of / 2;"),
            ("a = i++ / b; // the ` it", "a = i++ / b;"),
            ("a = i-- / b; /* it */ it", "a = i-- / b;          it"),
            ("a = b! / c; // ` it", "a = b! / c;"),
            ("a = (b)! / c / it", "a = (b)! / c / it"),
            ("a = o.return / 2 / it", "a = o.return / 2 / it"),
            ("a = `t` / 2 / it", "a = ` ` / 2 / it"),
            (
                "a = l.with(0, 1) / n + `a/b`; it",
                "a = l.with(0, 1) / n + `   `; it",
            ),
            (
                "a = l.for(0) / n + `a/b`; it",
                "a = l.for(0) / n + `   `; it",
            ),
            (
                "a = l\n  .if(0) / n + `a/b`; it",
                "a = l\n  .if(0) / n + `   `; it",
            ),
            (
                "a = l?.while(0) / n + `a/b`; it",
                "a = l?.while(0) / n + `   `; it",
            ),
            (
                "a = this.#with(0) / n + `a/b`; it",
                "a = this.#with(0) / n + `   `; it",
            ),
            (
                "a = await (b) / n + `a/b`; it",
                "a = await (b) / n + `   `; it",
            ),
            ("<Row a={x} /> it <br />", "<Row a={x} /> it <br />"),
            (
                "{#if a}<p>it</p>{/if} {#each b as c}{/each}",
                "{#if a}<p>it</p>{/if} {#each b as c}{/each}",
            ),
        ] {
            assert_eq!(code(text, Lang::Script).trim_end(), want);
        }
    }

    #[test]
    fn a_slash_where_a_value_is_due_opens_a_regex() {
        for text in [
            "if (enabled) /it.skip(foo)/.test(input);",
            "if (a) /`/.test(s); it",
            "while (f(x)) /it/.exec(s);",
            "for (const a of b) /it/.test(a);",
            "x = !/it/.test(s);",
            "x = a && !/it/.test(s);",
            "x = (/it/).test(s);",
            "x = [/it/, /it/];",
            "x = a ? /it/ : /it/;",
            "return /it/.test(s);",
            "x = typeof /it/;",
            "x = a + /it/.source;",
            "x = { r: /it/ };",
        ] {
            let code = code(text, Lang::Script);
            let tail = text.ends_with(" it");
            assert_eq!(
                code.matches("it").count(),
                usize::from(tail),
                "{text} -> {code}"
            );
            assert!(!code.contains('`'), "{text} -> {code}");
        }
        let awaited = code("for await (const a of b) /`/.test(a);", Lang::Script);
        assert_eq!(awaited, "for await (const a of b) / /.test(a);");
    }

    #[test]
    fn keeps_strings_when_only_comments_are_removed() {
        let lexed = split("f('a' /* b */, \"c\") // d", Lang::Script);
        assert_eq!(lexed.code, "f(' '        , \" \")     ");
        assert_eq!(lexed.uncommented, "f('a'        , \"c\")     ");
    }

    #[test]
    fn an_open_literal_runs_to_the_end_without_panicking() {
        assert_eq!(code("a \"open é", Lang::Rust), "a \"       ");
        assert_eq!(code("a 'open\nb", Lang::Script), "a '    \nb");
        assert_eq!(code("/* open", Lang::Script), "       ");
        assert_eq!(code("r#\"é", Lang::Rust), "r#\"  ");
    }
}
