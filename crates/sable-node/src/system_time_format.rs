use napi_derive::napi;

#[napi(object)]
pub struct SystemTimeFormat {
    pub hour12: Option<bool>,
    pub first_day: Option<u8>,
}

#[napi]
#[must_use]
pub fn system_time_format() -> SystemTimeFormat {
    let format = sable_time_format::system_time_format();
    SystemTimeFormat {
        hour12: format.hour12,
        first_day: format.first_day,
    }
}
