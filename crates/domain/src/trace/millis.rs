//! A duration travels as whole milliseconds. A finer one is refused rather
//! than rounded, so that what is saved reads back equal.

use std::time::Duration;

use serde::{Deserialize, Deserializer, Serializer, ser::Error};

fn whole_millis(duration: Duration) -> Option<u64> {
    let millis = u64::try_from(duration.as_millis()).ok()?;
    (Duration::from_millis(millis) == duration).then_some(millis)
}

pub fn serialize<S: Serializer>(duration: &Duration, serializer: S) -> Result<S::Ok, S::Error> {
    let millis = whole_millis(*duration)
        .ok_or_else(|| S::Error::custom("duration must be a whole number of milliseconds"))?;
    serializer.serialize_u64(millis)
}

pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Duration, D::Error> {
    u64::deserialize(deserializer).map(Duration::from_millis)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_whole_milliseconds_can_be_written() {
        assert_eq!(whole_millis(Duration::from_millis(1_500)), Some(1_500));
        assert_eq!(whole_millis(Duration::from_micros(1_500)), None);
        assert_eq!(whole_millis(Duration::MAX), None);
    }
}
