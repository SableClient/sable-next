use objc2_foundation::{NSCalendar, NSDateFormatter, NSLocale, NSString};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SystemTimeFormat {
    hour12: Option<bool>,
    /// 0 is Sunday.
    first_day: Option<u8>,
}

/// Reads the clock and first weekday the user set in the system's region settings.
#[tauri::command]
pub(crate) fn system_time_format() -> SystemTimeFormat {
    let locale = NSLocale::autoupdatingCurrentLocale();
    // `j` asks for the hour field in the locale's preferred cycle, including the 24-hour override.
    let pattern = NSDateFormatter::dateFormatFromTemplate_options_locale(
        &NSString::from_str("j"),
        0,
        Some(&locale),
    );
    let first_weekday = NSCalendar::autoupdatingCurrentCalendar().firstWeekday();
    SystemTimeFormat {
        hour12: pattern.map(|pattern| uses_12_hour(&pattern.to_string())),
        first_day: from_apple_weekday(first_weekday),
    }
}

/// Quoted text in an ICU pattern is literal, so the `h` in `HH 'Uhr'` is not an hour field.
fn uses_12_hour(pattern: &str) -> bool {
    pattern
        .split('\'')
        .step_by(2)
        .any(|fields| fields.contains(['h', 'K']))
}

/// Apple counts weekdays from 1 for Sunday.
fn from_apple_weekday(weekday: usize) -> Option<u8> {
    (1..=7)
        .contains(&weekday)
        .then(|| u8::try_from(weekday - 1).ok())
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_hour_cycle_from_pattern() {
        assert!(uses_12_hour("h a"));
        assert!(uses_12_hour("K a"));
        assert!(!uses_12_hour("HH"));
        assert!(!uses_12_hour("HH 'Uhr'"));
        assert!(uses_12_hour("'Uhr' h a"));
    }

    #[test]
    fn counts_weekdays_from_sunday() {
        assert_eq!(from_apple_weekday(1), Some(0));
        assert_eq!(from_apple_weekday(2), Some(1));
        assert_eq!(from_apple_weekday(7), Some(6));
        assert_eq!(from_apple_weekday(0), None);
    }
}
