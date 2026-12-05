#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SystemTimeFormat {
    hour12: Option<bool>,
    /// 0 is Sunday.
    first_day: Option<u8>,
}

#[tauri::command]
pub(crate) fn system_time_format() -> SystemTimeFormat {
    let format = sable_time_format::system_time_format();
    SystemTimeFormat {
        hour12: format.hour12,
        first_day: format.first_day,
    }
}
