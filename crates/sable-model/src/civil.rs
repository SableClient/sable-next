use jiff::civil::Date;

pub(crate) use matrix_markup::datetime::{format_datetime, format_ms};

pub(crate) const MS_PER_DAY: i64 = 86_400_000;

/// A real date; months are 1-based.
pub(crate) fn date(year: i64, month: i64, day: i64) -> Option<Date> {
    Date::new(
        i16::try_from(year).ok()?,
        i8::try_from(month).ok()?,
        i8::try_from(day).ok()?,
    )
    .ok()
}
