//! A small JSON reader, enough for `package.json` files.

use anyhow::{Result, bail};
use std::iter::Peekable;
use std::str::Chars;

/// A parsed JSON value. Numbers are kept as text; no check needs them.
#[derive(Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Number(String),
    String(String),
    Array(Vec<Json>),
    Object(Vec<(String, Json)>),
}

impl Json {
    /// The value under `key` if this is an object that has it.
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Object(members) => members.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    /// The keys of this object, or nothing if it is not one.
    pub fn keys(&self) -> Vec<&str> {
        match self {
            Json::Object(members) => members.iter().map(|(k, _)| k.as_str()).collect(),
            _ => Vec::new(),
        }
    }
}

/// Parses one JSON document.
pub fn parse(text: &str) -> Result<Json> {
    let mut parser = Parser {
        chars: text.chars().peekable(),
    };
    let value = parser.value()?;
    parser.space();
    if let Some(c) = parser.chars.next() {
        bail!("unexpected `{c}` after the JSON value");
    }
    Ok(value)
}

struct Parser<'a> {
    chars: Peekable<Chars<'a>>,
}

impl Parser<'_> {
    fn space(&mut self) {
        while self.chars.next_if(|c| c.is_whitespace()).is_some() {}
    }

    fn take(&mut self, keep: impl Fn(char) -> bool) -> String {
        let mut text = String::new();
        while let Some(c) = self.chars.next_if(|c| keep(*c)) {
            text.push(c);
        }
        text
    }

    fn expect(&mut self, want: char) -> Result<()> {
        self.space();
        match self.chars.next() {
            Some(c) if c == want => Ok(()),
            other => bail!("expected `{want}`, found {other:?}"),
        }
    }

    fn value(&mut self) -> Result<Json> {
        self.space();
        match self.chars.peek().copied() {
            Some('{') => self.object(),
            Some('[') => self.array(),
            Some('"') => self.string().map(Json::String),
            Some(c) if c == '-' || c.is_ascii_digit() => Ok(Json::Number(
                self.take(|c| c.is_ascii_digit() || "+-.eE".contains(c)),
            )),
            Some(c) if c.is_ascii_alphabetic() => {
                match self.take(|c| c.is_ascii_alphabetic()).as_str() {
                    "true" => Ok(Json::Bool(true)),
                    "false" => Ok(Json::Bool(false)),
                    "null" => Ok(Json::Null),
                    word => bail!("unexpected `{word}`"),
                }
            }
            other => bail!("unexpected {other:?}"),
        }
    }

    /// Reads the rest of a list after its opening bracket, up to `close`.
    fn items(&mut self, close: char, mut item: impl FnMut(&mut Self) -> Result<()>) -> Result<()> {
        self.space();
        if self.chars.next_if_eq(&close).is_some() {
            return Ok(());
        }
        loop {
            item(self)?;
            self.space();
            match self.chars.next() {
                Some(',') => {}
                Some(c) if c == close => return Ok(()),
                other => bail!("expected `,` or `{close}`, found {other:?}"),
            }
        }
    }

    fn object(&mut self) -> Result<Json> {
        self.expect('{')?;
        let mut members = Vec::new();
        self.items('}', |p| {
            p.space();
            let key = p.string()?;
            p.expect(':')?;
            members.push((key, p.value()?));
            Ok(())
        })?;
        Ok(Json::Object(members))
    }

    fn array(&mut self) -> Result<Json> {
        self.expect('[')?;
        let mut values = Vec::new();
        self.items(']', |p| {
            values.push(p.value()?);
            Ok(())
        })?;
        Ok(Json::Array(values))
    }

    fn string(&mut self) -> Result<String> {
        self.expect('"')?;
        let mut text = String::new();
        loop {
            match self.chars.next() {
                Some('"') => return Ok(text),
                Some('\\') => text.push(self.escape()?),
                Some(c) => text.push(c),
                None => bail!("unterminated string"),
            }
        }
    }

    fn escape(&mut self) -> Result<char> {
        Ok(match self.chars.next() {
            Some('n') => '\n',
            Some('t') => '\t',
            Some('r') => '\r',
            Some('b') => '\u{8}',
            Some('f') => '\u{c}',
            Some('u') => {
                let hex: String = (0..4).filter_map(|_| self.chars.next()).collect();
                char::from_u32(u32::from_str_radix(&hex, 16)?)
                    .unwrap_or(char::REPLACEMENT_CHARACTER)
            }
            Some(c) => c,
            None => bail!("unterminated escape"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_package_manifest() {
        let doc = parse(
            r#"{"name": "a\"b", "v": [1, -2.5e3, true, null], "deps": {"x": "^1", "@s/y": "2"}}"#,
        )
        .unwrap();
        assert_eq!(doc.get("name"), Some(&Json::String("a\"b".into())));
        assert_eq!(doc.get("deps").unwrap().keys(), ["x", "@s/y"]);
        assert_eq!(parse(" {} ").unwrap(), Json::Object(Vec::new()));
    }

    #[test]
    fn rejects_broken_json() {
        for text in ["{", r#"{"a" 1}"#, "[1 2]", "nope", r#""open"#, "{} x"] {
            assert!(parse(text).is_err(), "{text}");
        }
    }
}
