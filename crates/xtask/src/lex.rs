//! Blanks out comments and literals, so the scanners only see code.

/// The two syntaxes the scanners read. `Script` covers TypeScript,
/// JavaScript and Svelte.
#[derive(Clone, Copy, PartialEq)]
pub enum Lang {
    Rust,
    Script,
}

/// `text` with every comment and the inside of every string and char literal
/// replaced by spaces. Offsets and line breaks stay where they were.
pub fn code(text: &str, lang: Lang) -> String {
    let bytes = text.as_bytes();
    let mut out = bytes.to_vec();
    let mut at = 0;
    while at < bytes.len() {
        let Some((from, to, next)) = literal(bytes, at, lang) else {
            at += 1;
            continue;
        };
        for byte in &mut out[from..to.min(bytes.len())] {
            if *byte != b'\n' {
                *byte = b' ';
            }
        }
        at = next.max(at + 1);
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The comment or literal starting at `at`: the span to blank, and where to go on.
fn literal(bytes: &[u8], at: usize, lang: Lang) -> Option<(usize, usize, usize)> {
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
    let in_name = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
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
    fn an_open_literal_runs_to_the_end_without_panicking() {
        assert_eq!(code("a \"open é", Lang::Rust), "a \"       ");
        assert_eq!(code("a 'open\nb", Lang::Script), "a '    \nb");
        assert_eq!(code("/* open", Lang::Script), "       ");
        assert_eq!(code("r#\"é", Lang::Rust), "r#\"  ");
    }
}
