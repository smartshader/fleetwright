//! A duration travels as whole milliseconds. Anything finer is cut off on
//! write, because refusing it would lose the whole event.

use std::{num::TryFromIntError, time::Duration};

use serde::{Deserialize, Deserializer, Serializer, ser::Error};

fn whole_millis(duration: Duration) -> Result<u64, TryFromIntError> {
    u64::try_from(duration.as_millis())
}

pub fn serialize<S: Serializer>(duration: &Duration, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_u64(whole_millis(*duration).map_err(S::Error::custom)?)
}

pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Duration, D::Error> {
    u64::deserialize(deserializer).map(Duration::from_millis)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_finer_duration_is_cut_to_whole_milliseconds() {
        assert_eq!(whole_millis(Duration::from_micros(1_999)), Ok(1));
        assert_eq!(whole_millis(Duration::from_nanos(1)), Ok(0));
        assert_eq!(whole_millis(Duration::from_millis(1_500)), Ok(1_500));
        assert!(whole_millis(Duration::MAX).is_err());
    }
}
