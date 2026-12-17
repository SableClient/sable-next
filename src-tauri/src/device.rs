#[cfg(mobile)]
pub(crate) struct Platform {
    pub(crate) os: &'static str,
    pub(crate) version: Option<String>,
    pub(crate) model: Option<String>,
}

#[cfg(target_os = "android")]
pub(crate) fn platform() -> &'static Platform {
    static PLATFORM: std::sync::OnceLock<Platform> = std::sync::OnceLock::new();
    PLATFORM.get_or_init(|| {
        let properties = android_system_properties::AndroidSystemProperties::new();
        Platform {
            os: "Android",
            version: properties.get("ro.build.version.release"),
            model: properties.get("ro.product.model"),
        }
    })
}

#[cfg(target_os = "ios")]
pub(crate) fn platform() -> &'static Platform {
    static PLATFORM: std::sync::OnceLock<Platform> = std::sync::OnceLock::new();
    PLATFORM.get_or_init(|| Platform {
        os: "iOS",
        version: Some(crate::ios::os_version()),
        model: crate::ios::device_model(),
    })
}

/// iOS reports a hardware identifier such as `iPhone15,2`, Android a product name such as `Pixel 9`.
fn model_name(os: &str, model: &str) -> String {
    if os == "iOS" {
        model
            .trim_end_matches(|c: char| c.is_ascii_digit() || c == ',')
            .to_owned()
    } else {
        model.to_owned()
    }
}

#[cfg(mobile)]
#[tauri::command]
pub(crate) fn device_model() -> Option<String> {
    let platform = platform();
    let model = platform.model.as_deref()?.trim();
    (!model.is_empty()).then(|| model_name(platform.os, model))
}

#[cfg(test)]
mod tests {
    use super::model_name;

    #[test]
    fn an_ios_identifier_becomes_the_device_family() {
        assert_eq!(model_name("iOS", "iPhone15,2"), "iPhone");
        assert_eq!(model_name("iOS", "iPad13,18"), "iPad");
        assert_eq!(model_name("Android", "Pixel 9"), "Pixel 9");
    }
}
