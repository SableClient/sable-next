use jiff::{
    SignedDuration,
    civil::{Date, DateTime},
    fmt::temporal::DateTimePrinter,
};

const UNIX_EPOCH: Date = Date::constant(1970, 1, 1);

/// Milliseconds since 1970 as `YYYY-MM-DDTHH:MM:SS`, read in UTC, for years 0 to 9999.
#[must_use]
pub fn format_ms(ms: i64) -> Option<String> {
    let at = UNIX_EPOCH
        .at(0, 0, 0, 0)
        .checked_add(SignedDuration::from_secs(ms.div_euclid(1000)))
        .ok()?;
    (at.year() >= 0).then(|| format_datetime(at))
}

#[must_use]
pub fn format_datetime(at: DateTime) -> String {
    DateTimePrinter::new()
        .precision(Some(0))
        .datetime_to_string(&at)
}
