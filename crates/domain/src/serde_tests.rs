//! Deserialising goes through the same checks as constructing. No format
//! library is allowed here, so the input is a small tree of values.

use serde::de::value::{Error, MapDeserializer, SeqDeserializer};
use serde::de::{DeserializeOwned, Deserializer, IntoDeserializer, Visitor};

use crate::*;
use Value::{List, Map, Null, Num, Str};

#[derive(Clone)]
enum Value {
    Null,
    Num(u64),
    Str(&'static str),
    List(Vec<Value>),
    Map(Vec<(&'static str, Value)>),
}

impl<'de> Deserializer<'de> for Value {
    type Error = Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self {
            Null => visitor.visit_unit(),
            Num(number) => visitor.visit_u64(number),
            Str(text) => visitor.visit_str(text),
            List(items) => visitor.visit_seq(SeqDeserializer::new(items.into_iter())),
            Map(entries) => visitor.visit_map(MapDeserializer::new(entries.into_iter())),
        }
    }

    fn deserialize_option<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self {
            Null => visitor.visit_none(),
            value => visitor.visit_some(value),
        }
    }

    fn deserialize_newtype_struct<V: Visitor<'de>>(
        self,
        _name: &'static str,
        visitor: V,
    ) -> Result<V::Value, Error> {
        visitor.visit_newtype_struct(self)
    }

    fn deserialize_enum<V: Visitor<'de>>(
        self,
        _name: &'static str,
        _variants: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Error> {
        match self {
            Str(text) => visitor.visit_enum(text.into_deserializer()),
            _ => Err(serde::de::Error::custom("expected a variant name")),
        }
    }

    serde::forward_to_deserialize_any! {
        bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string bytes byte_buf
        unit unit_struct seq tuple tuple_struct map struct identifier ignored_any
    }
}

impl IntoDeserializer<'_> for Value {
    type Deserializer = Self;

    fn into_deserializer(self) -> Self {
        self
    }
}

fn read<T: DeserializeOwned>(value: Value) -> Result<T, String> {
    T::deserialize(value).map_err(|error| error.to_string())
}

fn rejected<T: DeserializeOwned + std::fmt::Debug>(value: Value) -> String {
    read::<T>(value).expect_err("an invalid value was accepted")
}

fn repo(owner: &'static str) -> Value {
    Map(vec![("owner", Str(owner)), ("name", Str("fleetwright"))])
}

fn task(state: &'static str, issue: u64, review_rounds: u64) -> Value {
    Map(vec![
        ("id", Str("340282366920938463463374607431768211455")),
        ("repo", repo("smartshader")),
        ("issue", Num(issue)),
        ("depends_on", List(vec![Num(4)])),
        ("work_type", Str("implementation")),
        ("model", Str("opus")),
        ("state", Str(state)),
        ("review_rounds", Num(review_rounds)),
    ])
}

fn envelope(schema: u64, seq: u64, kind: &'static str, payload: Value) -> Value {
    Map(vec![
        ("schema", Num(schema)),
        ("run_id", Str("3")),
        ("seq", Num(seq)),
        ("at", Num(1_000)),
        ("kind", Str(kind)),
        ("payload", payload),
    ])
}

fn event(schema: u64, seq: u64) -> Value {
    let payload = Map(vec![("outcome", Str("failed")), ("reason", Str("tests"))]);
    envelope(schema, seq, "run.finished", payload)
}

fn payload(kind: TraceKind) -> Value {
    let text = Str("x");
    let fields = |names: &[&'static str]| names.iter().map(|n| (*n, text.clone())).collect();
    let counts = |names: &[&'static str]| names.iter().map(|n| (*n, Num(1))).collect();
    Map(match kind {
        TraceKind::RunStarted => fields(&["agent", "model", "sandbox"]),
        TraceKind::AgentMessage => fields(&["text"]),
        TraceKind::AgentToolCall => fields(&["tool", "input_summary"]),
        TraceKind::AgentToolResult => vec![
            ("tool", text.clone()),
            ("outcome", Str("success")),
            ("output_summary", text.clone()),
        ],
        TraceKind::FileEdited => vec![
            ("path", text.clone()),
            ("lines_added", Num(1)),
            ("lines_removed", Num(1)),
        ],
        TraceKind::CommandRan => vec![
            ("command", text.clone()),
            ("exit_code", Null),
            ("duration", Num(1)),
        ],
        TraceKind::TestResult => counts(&["passed", "failed", "skipped"]),
        TraceKind::UsageReported => counts(&["input_tokens", "output_tokens"]),
        TraceKind::RunFinished => vec![("outcome", Str("succeeded"))],
    })
}

#[test]
fn valid_values_deserialise() {
    let read_task: Task = read(task("awaiting_review", 5, 2)).unwrap();
    assert_eq!(read_task.id(), TaskId::new(u128::MAX));
    assert_eq!(read_task.state(), TaskState::AwaitingReview);
    assert_eq!(read_task.review_rounds(), 2);

    let read_run: Run = read(Map(vec![
        ("id", Str("10")),
        ("task_id", Str("1")),
        ("attempt", Num(2)),
        ("feedback", Null),
        ("state", Str("timed_out")),
    ]))
    .unwrap();
    assert_eq!(read_run.state(), RunState::TimedOut);
    assert_eq!(read_run.feedback(), None);

    let outcome = RunOutcome::Failed {
        reason: "tests".to_owned(),
    };
    let expected = TraceEvent::new(
        RunId::new(3),
        Seq::FIRST,
        Timestamp::from_unix_millis(1_000),
        TracePayload::RunFinished(RunFinished { outcome }),
    );
    assert_eq!(read(event(1, 1)), Ok(expected));
}

#[test]
fn every_trace_kind_deserialises_by_its_schema_name() {
    for kind in [
        TraceKind::RunStarted,
        TraceKind::AgentMessage,
        TraceKind::AgentToolCall,
        TraceKind::AgentToolResult,
        TraceKind::FileEdited,
        TraceKind::CommandRan,
        TraceKind::TestResult,
        TraceKind::UsageReported,
        TraceKind::RunFinished,
    ] {
        let value = envelope(1, 1, kind.as_str(), payload(kind));
        let event = read::<TraceEvent>(value);
        assert_eq!(event.map(|e| e.kind()), Ok(kind), "{}", kind.as_str());
    }
}

#[test]
fn a_command_duration_is_read_as_whole_milliseconds() {
    let command = |duration| {
        let fields = vec![
            ("command", Str("x")),
            ("exit_code", Null),
            ("duration", duration),
        ];
        read::<CommandRan>(Map(fields))
    };
    let read_back = command(Num(1_500)).map(|c| c.duration);
    assert_eq!(read_back, Ok(std::time::Duration::from_millis(1_500)));
    assert!(command(Str("1500")).is_err());
    assert!(command(Map(vec![("secs", Num(1)), ("nanos", Num(0))])).is_err());
}

#[test]
fn state_names_match_the_serialised_names() {
    for state in [
        TaskState::Blocked,
        TaskState::Queued,
        TaskState::Claimed,
        TaskState::Running,
        TaskState::AwaitingReview,
        TaskState::Requeued,
        TaskState::Done,
        TaskState::Failed,
    ] {
        assert_eq!(read(Str(state.as_str())), Ok(state));
    }
    for state in [
        RunState::Starting,
        RunState::Running,
        RunState::Succeeded,
        RunState::Failed,
        RunState::TimedOut,
    ] {
        assert_eq!(read(Str(state.as_str())), Ok(state));
    }
    rejected::<TaskState>(Str("paused"));
}

#[test]
fn invalid_values_do_not_deserialise() {
    assert!(rejected::<Task>(task("queued", 5, 1)).contains("review_rounds"));
    rejected::<Task>(task("claimed", 0, 0));
    rejected::<IssueNumber>(Num(0));
    rejected::<Attempt>(Num(0));
    rejected::<Seq>(Num(0));
    rejected::<TaskId>(Str("seven"));
    rejected::<RunId>(Str("-1"));
    assert!(rejected::<Repository>(repo("a/b")).contains("repo.owner"));
    assert!(rejected::<ModelName>(Str("  ")).contains("model"));
    assert!(rejected::<TraceEvent>(event(2, 1)).contains("schema"));
    rejected::<TraceEvent>(event(1, 0));
}
