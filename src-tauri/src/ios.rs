use std::{
    ffi::{CString, OsStr},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use block2::RcBlock;
use objc2::{
    msg_send,
    rc::{Retained, autoreleasepool},
    runtime::{AnyClass, AnyObject, ClassBuilder, MessageReceiver, Sel},
    sel,
};
use objc2_av_foundation::{
    AVAssetExportPreset1920x1080, AVAssetExportSession, AVAssetExportSessionStatus,
    AVFileTypeMPEG4, AVURLAsset,
};
use objc2_core_foundation::{CGFloat, CGSize};
use objc2_foundation::{NSArray, NSData, NSError, NSSortDescriptor, NSString, NSURL};
use objc2_photos::{
    PHAccessLevel, PHAsset, PHAssetCreationRequest, PHAssetMediaType, PHAssetResource,
    PHAssetResourceManager, PHAssetResourceRequestOptions, PHAssetResourceType,
    PHAuthorizationStatus, PHFetchOptions, PHImageContentMode, PHImageManager,
    PHImageRequestOptions, PHImageRequestOptionsResizeMode, PHPhotoLibrary,
};

#[tauri::command]
pub(crate) async fn open_in_app_auth_url(
    window: tauri::WebviewWindow,
    id: String,
    url: String,
) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "invalid authentication URL")?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("authentication requires an HTTP or HTTPS URL".into());
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |webview| {
            let sender = Mutex::new(Some(sender));
            let completion = RcBlock::new(move |presented: objc2::runtime::Bool| {
                if let Ok(mut sender) = sender.lock()
                    && let Some(sender) = sender.take()
                {
                    let _ = sender.send(presented.as_bool());
                }
            });
            let Some(class) = AnyClass::get(c"SableAuthBrowser") else {
                return;
            };
            let value = NSString::from_str(parsed.as_str());
            let id = NSString::from_str(&id);
            let Some(url) = NSURL::URLWithString(&value) else {
                return;
            };
            // SAFETY: with_webview runs on the main thread and view_controller() is the live UIViewController owned by the webview
            let controller: &AnyObject = unsafe { &*webview.view_controller().cast::<AnyObject>() };
            // SAFETY: SableAuthBrowser declares presentURL:id:from:completion: as (NSURL, NSString, UIViewController, void block) returning void, all arguments are live objects
            unsafe {
                let _: () = msg_send![class,
                    presentURL: &*url,
                    id: &*id,
                    from: controller,
                    completion: &*completion
                ];
            }
        })
        .map_err(|error| error.to_string())?;
    if receiver
        .await
        .map_err(|_| "authentication browser is unavailable")?
    {
        Ok(())
    } else {
        Err("authentication browser could not be presented".into())
    }
}

#[tauri::command]
pub(crate) async fn top_bar_insets(
    window: tauri::WebviewWindow,
) -> Result<Option<[f64; 3]>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |webview| {
            let insets = AnyClass::get(c"SableSafeArea").and_then(|class| {
                // SAFETY: with_webview runs on the main thread and inner() is the live WKWebView
                let view: &AnyObject = unsafe { &*webview.inner().cast::<AnyObject>() };
                // SAFETY: SableSafeArea declares topBarInsetsIn: as (UIView) returning a non-nil NSArray of NSNumber
                let values: &AnyObject = unsafe { msg_send![class, topBarInsetsIn: view] };
                // SAFETY: NSArray.count returns NSUInteger
                let count: usize = unsafe { msg_send![values, count] };
                (count == 3).then(|| {
                    std::array::from_fn(|index| {
                        // SAFETY: index is below count, so objectAtIndex: returns an NSNumber
                        let value: &AnyObject = unsafe { msg_send![values, objectAtIndex: index] };
                        // SAFETY: each element is an NSNumber
                        unsafe { msg_send![value, doubleValue] }
                    })
                })
            });
            let _ = sender.send(insets);
        })
        .map_err(|error| error.to_string())?;
    receiver
        .await
        .map_err(|_| "safe area is unavailable".into())
}

#[tauri::command]
pub(crate) async fn share_url(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |webview| {
            let shown = match (
                AnyClass::get(c"SableLinkShare"),
                NSURL::URLWithString(&NSString::from_str(&url)),
            ) {
                (Some(class), Some(url)) => {
                    // SAFETY: with_webview runs on the main thread and view_controller() is the live UIViewController owned by the webview
                    let controller: &AnyObject =
                        unsafe { &*webview.view_controller().cast::<AnyObject>() };
                    // SAFETY: SableLinkShare declares presentURL:from: as (NSURL, UIViewController) returning BOOL, both arguments are live objects
                    let shown: objc2::runtime::Bool =
                        unsafe { msg_send![class, presentURL: &*url, from: controller] };
                    shown.as_bool()
                }
                _ => false,
            };
            let _ = sender.send(shown);
        })
        .map_err(|error| error.to_string())?;
    if receiver.await.map_err(|_| "share sheet is unavailable")? {
        Ok(())
    } else {
        Err("share sheet could not be presented".into())
    }
}

#[tauri::command]
pub(crate) async fn close_in_app_auth_window(
    window: tauri::WebviewWindow,
    id: String,
) -> Result<(), String> {
    window
        .with_webview(move |_| {
            if let Some(class) = AnyClass::get(c"SableAuthBrowser") {
                let id = NSString::from_str(&id);
                // SAFETY: SableAuthBrowser declares dismissWithId: taking an NSString and returning void
                let _: () = unsafe { msg_send![class, dismissWithId: &*id] };
            }
        })
        .map_err(|error| error.to_string())
}

pub(crate) fn watch_network() -> Result<(), String> {
    let class = AnyClass::get(c"SableNetwork").ok_or("network monitor bridge is unavailable")?;
    let handler = RcBlock::new(
        |available: objc2::runtime::Bool, unmetered: objc2::runtime::Bool| {
            crate::network::set_state(available.as_bool(), unmetered.as_bool());
        },
    );
    // SAFETY: SableNetwork declares startWithHandler: taking a (BOOL, BOOL) block and returning void, and the callee copies the block
    let _: () = unsafe { msg_send![class, startWithHandler: &*handler] };
    Ok(())
}

pub(crate) fn os_version() -> String {
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    format!(
        "{}.{}.{}",
        version.majorVersion, version.minorVersion, version.patchVersion
    )
}

pub(crate) fn device_model() -> Option<String> {
    let mut info = std::mem::MaybeUninit::<libc::utsname>::zeroed();
    // SAFETY: uname fills the struct it is given and returns 0 on success
    if unsafe { libc::uname(info.as_mut_ptr()) } != 0 {
        return None;
    }
    // SAFETY: uname succeeded, so the struct is initialized
    let info = unsafe { info.assume_init() };
    // SAFETY: uname NUL-terminates `machine`, and `info` outlives the borrow
    let machine = unsafe { std::ffi::CStr::from_ptr(info.machine.as_ptr()) };
    Some(machine.to_string_lossy().into_owned()).filter(|model| !model.is_empty())
}

/// Synchronizes the native SDK with the webview's telemetry preference.
pub(crate) fn set_sentry_enabled(enabled: bool) -> Result<(), String> {
    share_sentry_consent(enabled)?;
    let class = AnyClass::get(c"SableSentry").ok_or("Sentry Cocoa bridge is unavailable")?;
    let dsn = NSString::from_str(option_env!("SENTRY_DSN").unwrap_or_default());
    let environment = NSString::from_str(option_env!("SENTRY_ENVIRONMENT").unwrap_or_default());
    let release = NSString::from_str(option_env!("SENTRY_APP_VERSION").unwrap_or_default());
    // SAFETY: SableSentry declares setEnabled:dsn:environment:release: as (BOOL, NSString, NSString, NSString) returning void, all strings are live
    unsafe {
        let _: () = msg_send![class,
            setEnabled: enabled,
            dsn: &*dsn,
            environment: &*environment,
            release: &*release
        ];
    }
    Ok(())
}

/// Adds a breadcrumb with the current memory footprint to the native Sentry SDK.
pub(crate) fn sentry_note(message: &str) {
    let Some(class) = AnyClass::get(c"SableSentry") else {
        return;
    };
    let message = NSString::from_str(message);
    // SAFETY: SableSentry declares note: taking an NSString and returning void, the string is live
    unsafe {
        let _: () = msg_send![class, note: &*message];
    }
}

/// The notification extension reports failures only while this file exists.
fn share_sentry_consent(enabled: bool) -> Result<(), String> {
    let path = shared_store_dir()?.join("sentry.json");
    let Some(dsn) = option_env!("SENTRY_DSN").filter(|dsn| enabled && !dsn.is_empty()) else {
        return match std::fs::remove_file(&path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
            _ => Ok(()),
        };
    };
    let value = serde_json::json!({
        "dsn": dsn,
        "environment": option_env!("SENTRY_ENVIRONMENT"),
        "release": option_env!("SENTRY_APP_VERSION"),
    });
    std::fs::write(path, value.to_string()).map_err(|error| error.to_string())
}

/// # Errors
/// When the Info.plist lacks `SableKeychainGroup`.
pub(crate) fn keychain_group() -> Result<String, String> {
    use objc2_foundation::NSBundle;
    NSBundle::mainBundle()
        .objectForInfoDictionaryKey(&NSString::from_str("SableKeychainGroup"))
        .and_then(|value| value.downcast::<NSString>().ok())
        .map(|group| group.to_string())
        .ok_or_else(|| "missing SableKeychainGroup in Info.plist".to_owned())
}

/// # Errors
/// When the signed app has no accessible App Group container.
pub(crate) fn shared_store_dir() -> Result<std::path::PathBuf, String> {
    use objc2_foundation::{NSBundle, NSFileManager};
    let bundle = NSBundle::mainBundle();
    let identifier = bundle
        .bundleIdentifier()
        .ok_or("missing bundle identifier")?;
    let group = NSString::from_str(&format!("group.{identifier}"));
    let url = NSFileManager::defaultManager()
        .containerURLForSecurityApplicationGroupIdentifier(&group)
        .ok_or("App Group container unavailable; enable the shared App Group entitlement")?;
    let path = url
        .path()
        .ok_or("App Group container has no filesystem path")?;
    let root = std::path::PathBuf::from(path.to_string()).join("Sable");
    std::fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    Ok(root)
}

/// # Errors
/// When the attribute cannot be set.
pub(crate) fn exclude_from_backup(path: &std::path::Path) -> Result<(), String> {
    use objc2_foundation::{NSNumber, NSURL, NSURLIsExcludedFromBackupKey};
    let url =
        NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&path.to_string_lossy()), true);
    let excluded = NSNumber::numberWithBool(true);
    // SAFETY: the backup exclusion key takes an NSNumber holding a boolean.
    unsafe { url.setResourceValue_forKey_error(Some(&excluded), NSURLIsExcludedFromBackupKey) }
        .map_err(|error| error.to_string())
}

/// # Errors
/// When the shared policy cannot be written.
pub(crate) fn write_push_policy(policy: crate::NotificationPolicy) -> Result<(), String> {
    let root = shared_store_dir()?;
    let value = serde_json::to_vec(&policy).map_err(|error| error.to_string())?;
    sable_core::store::write_atomic(&root.join("push-policy.json"), &value)
        .map_err(|error| error.to_string())
}

#[link(name = "Photos", kind = "framework")]
unsafe extern "C" {}

fn allowed(status: PHAuthorizationStatus) -> bool {
    status == PHAuthorizationStatus::Authorized || status == PHAuthorizationStatus::Limited
}

fn authorize_blocking(level: PHAccessLevel) -> Result<(), String> {
    // SAFETY: a class method that only reads the current authorization and is callable from any thread
    let status = unsafe { PHPhotoLibrary::authorizationStatusForAccessLevel(level) };
    if allowed(status) {
        return Ok(());
    }
    if status != PHAuthorizationStatus::NotDetermined {
        return Err("photo library access was denied".into());
    }

    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    let sender = Mutex::new(Some(sender));
    let handler: RcBlock<dyn Fn(PHAuthorizationStatus)> = RcBlock::new(move |status| {
        if let Ok(mut sender) = sender.lock()
            && let Some(sender) = sender.take()
        {
            let _ = sender.send(status);
        }
    });
    // SAFETY: the handler block takes one PHAuthorizationStatus as the API requires, Photos copies it, and it may run on any queue because it only sends on a Mutex-guarded channel
    unsafe {
        PHPhotoLibrary::requestAuthorizationForAccessLevel_handler(level, &handler);
    }
    if allowed(
        receiver
            .recv()
            .map_err(|_| "photo authorization request was cancelled")?,
    ) {
        Ok(())
    } else {
        Err("photo library access was denied".into())
    }
}

async fn authorize() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| authorize_blocking(PHAccessLevel::AddOnly))
        .await
        .map_err(|error| error.to_string())?
}

fn write_to_photos(
    bytes: &[u8],
    filename: &str,
    resource_type: PHAssetResourceType,
) -> Result<(), String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let leaf = std::path::Path::new(filename)
        .file_name()
        .unwrap_or_else(|| OsStr::new("image"));
    let path = std::env::temp_dir().join(format!(
        "sable-photos-{}-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed),
        leaf.to_string_lossy()
    ));
    std::fs::write(&path, bytes).map_err(|error| format!("failed to write photo: {error}"))?;
    let file = NSString::from_str(&path.to_string_lossy());
    let url = NSURL::fileURLWithPath(&file);
    let change: RcBlock<dyn Fn()> = RcBlock::new(move || {
        // SAFETY: creation requests are only valid inside a performChanges block, which this closure is
        let request = unsafe { PHAssetCreationRequest::creationRequestForAsset() };
        // SAFETY: url is a live file URL to a file that exists until after performChangesAndWait returns
        unsafe { request.addResourceWithType_fileURL_options(resource_type, &url, None) };
    });
    // SAFETY: sharedPhotoLibrary has no preconditions
    let library = unsafe { PHPhotoLibrary::sharedPhotoLibrary() };
    // SAFETY: change is a live no-argument block that runs synchronously before this call returns
    let result =
        unsafe { library.performChangesAndWait_error(RcBlock::as_ptr(&change)) }.map_err(|error| {
            format!(
                "failed to save media to Photos: {}",
                error.localizedDescription()
            )
        });
    let _ = std::fs::remove_file(path);
    result
}

#[tauri::command]
pub(crate) async fn save_media_to_photos(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("the media bytes must ride the request body".into());
    };
    let filename = crate::decode_header(&request, "filename").ok_or("missing filename")?;
    let mime_type = crate::decode_header(&request, "mime-type").ok_or("missing mime-type")?;
    let resource_type = if mime_type.starts_with("image/") {
        PHAssetResourceType::Photo
    } else if mime_type.starts_with("video/") {
        PHAssetResourceType::Video
    } else {
        return Err("only images and videos can be saved to Photos".into());
    };
    let bytes = bytes.clone();
    authorize().await?;
    tauri::async_runtime::spawn_blocking(move || write_to_photos(&bytes, &filename, resource_type))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(serde::Serialize)]
pub(crate) struct RecentMedia {
    id: String,
    kind: &'static str,
    name: String,
    duration: f64,
}

fn media_asset(id: &str) -> Result<Retained<PHAsset>, String> {
    let ids = NSArray::from_retained_slice(&[NSString::from_str(id)]);
    // SAFETY: ids is a live array of identifier strings and no options are passed
    let found = unsafe { PHAsset::fetchAssetsWithLocalIdentifiers_options(&ids, None) };
    // SAFETY: firstObject has no preconditions
    unsafe { found.firstObject() }.ok_or_else(|| "the photo is no longer in the library".into())
}

/// The edited rendering wins over the original, which still holds whatever a crop removed.
fn media_resource(asset: &PHAsset) -> Option<(Retained<PHAssetResource>, String)> {
    // SAFETY: a plain property read on a live asset
    let video = unsafe { asset.mediaType() } == PHAssetMediaType::Video;
    // SAFETY: asset is a live PHAsset
    let resources = unsafe { PHAssetResource::assetResourcesForAsset(asset) }.to_vec();
    let (edited, original) = if video {
        (
            PHAssetResourceType::FullSizeVideo,
            PHAssetResourceType::Video,
        )
    } else {
        (
            PHAssetResourceType::FullSizePhoto,
            PHAssetResourceType::Photo,
        )
    };
    let of = |kind: PHAssetResourceType| {
        resources
            .iter()
            // SAFETY: a plain property read on a live resource
            .find(|resource| unsafe { resource.r#type() } == kind)
    };
    let original = of(original)?;
    let chosen = of(edited).unwrap_or(original);
    // SAFETY: a plain property read on a live resource
    let shot = unsafe { original.originalFilename() }.to_string();
    // SAFETY: a plain property read on a live resource
    let rendered = unsafe { chosen.originalFilename() }.to_string();
    let name = std::path::Path::new(&shot).with_extension(
        std::path::Path::new(&rendered)
            .extension()
            .unwrap_or_default(),
    );
    Some((chosen.clone(), name.to_string_lossy().into_owned()))
}

fn recent_media_blocking(limit: usize) -> Result<Vec<RecentMedia>, String> {
    if !matches!(media_access(), "granted" | "limited") {
        return Ok(Vec::new());
    }
    autoreleasepool(|_| {
        let newest = NSSortDescriptor::sortDescriptorWithKey_ascending(
            Some(&NSString::from_str("creationDate")),
            false,
        );
        // SAFETY: new has no preconditions
        let options = unsafe { PHFetchOptions::new() };
        // SAFETY: creationDate is a sortable PHAsset key
        unsafe { options.setSortDescriptors(Some(&NSArray::from_retained_slice(&[newest]))) };
        // SAFETY: a plain property write on options this thread owns
        unsafe { options.setFetchLimit(limit) };
        // SAFETY: options is a live PHFetchOptions
        let assets = unsafe { PHAsset::fetchAssetsWithOptions(Some(&options)) };
        // SAFETY: count has no preconditions
        let count = unsafe { assets.count() };
        Ok((0..count)
            .filter_map(|index| {
                // SAFETY: index is below count
                let asset = unsafe { assets.objectAtIndex(index) };
                // SAFETY: a plain property read on a live asset
                let kind = unsafe { asset.mediaType() };
                let kind = if kind == PHAssetMediaType::Image {
                    "image"
                } else if kind == PHAssetMediaType::Video {
                    "video"
                } else {
                    return None;
                };
                let (_, name) = media_resource(&asset)?;
                Some(RecentMedia {
                    // SAFETY: a plain property read on a live asset
                    id: unsafe { asset.localIdentifier() }.to_string(),
                    kind,
                    name,
                    // SAFETY: a plain property read on a live asset
                    duration: unsafe { asset.duration() },
                })
            })
            .collect())
    })
}

#[link(name = "UIKit", kind = "framework")]
unsafe extern "C" {
    fn UIImageJPEGRepresentation(image: &AnyObject, quality: CGFloat) -> *mut NSData;
}

fn media_thumbnail_blocking(id: &str, size: f64) -> Result<Vec<u8>, String> {
    autoreleasepool(|_| {
        let asset = media_asset(id)?;
        let jpeg = Arc::new(Mutex::new(None));
        let sink = jpeg.clone();
        let handler: RcBlock<dyn Fn(*mut AnyObject, *mut AnyObject)> =
            RcBlock::new(move |image: *mut AnyObject, _info: *mut AnyObject| {
                // SAFETY: Photos hands over a live UIImage or nil
                let Some(image) = (unsafe { image.as_ref() }) else {
                    return;
                };
                // SAFETY: image is a live UIImage
                let data = unsafe { UIImageJPEGRepresentation(image, 0.8) };
                // SAFETY: the data is nil or an autoreleased NSData that outlives this block
                let data = unsafe { data.as_ref() };
                if let (Some(data), Ok(mut sink)) = (data, sink.lock()) {
                    *sink = Some(data.to_vec());
                }
            });
        // SAFETY: new has no preconditions
        let options = unsafe { PHImageRequestOptions::new() };
        // SAFETY: a plain property write on options this thread owns
        unsafe { options.setSynchronous(true) };
        // SAFETY: a plain property write on options this thread owns
        unsafe { options.setNetworkAccessAllowed(true) };
        // SAFETY: a plain property write on options this thread owns
        unsafe { options.setResizeMode(PHImageRequestOptionsResizeMode::Fast) };
        // SAFETY: defaultManager has no preconditions
        let manager = unsafe { PHImageManager::defaultManager() };
        // SAFETY: the selector takes a PHAsset, CGSize, PHImageContentMode, PHImageRequestOptions and a block of (UIImage, NSDictionary), and returns a 32-bit request id. A synchronous request runs the block on this thread before returning
        let _: i32 = unsafe {
            msg_send![
                &*manager,
                requestImageForAsset: &*asset,
                targetSize: CGSize::new(size, size),
                contentMode: PHImageContentMode::AspectFill,
                options: &*options,
                resultHandler: &*handler,
            ]
        };
        jpeg.lock()
            .ok()
            .and_then(|mut jpeg| jpeg.take())
            .ok_or_else(|| "the photo has no thumbnail".into())
    })
}

fn media_file_blocking(id: &str) -> Result<Vec<u8>, String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let path = std::env::temp_dir().join(format!(
        "sable-recent-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    autoreleasepool(|_| {
        let (resource, _) =
            media_resource(&*media_asset(id)?).ok_or("the photo has no file to send")?;
        let sender = Mutex::new(Some(sender));
        let done: RcBlock<dyn Fn(*mut NSError)> = RcBlock::new(move |error: *mut NSError| {
            // SAFETY: Photos hands over a live NSError or nil
            let failure =
                unsafe { error.as_ref() }.map(|error| error.localizedDescription().to_string());
            if let Ok(mut sender) = sender.lock()
                && let Some(sender) = sender.take()
            {
                let _ = sender.send(failure);
            }
        });
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        // SAFETY: new has no preconditions
        let options = unsafe { PHAssetResourceRequestOptions::new() };
        // SAFETY: a plain property write on options this thread owns
        unsafe { options.setNetworkAccessAllowed(true) };
        // SAFETY: defaultManager has no preconditions
        let manager = unsafe { PHAssetResourceManager::defaultManager() };
        // SAFETY: resource and url are live, Photos copies the block, and it may run on any queue because it only sends on a Mutex-guarded channel
        unsafe {
            manager.writeDataForAssetResource_toFile_options_completionHandler(
                &resource,
                &url,
                Some(&options),
                &done,
            );
        }
        Ok::<_, String>(())
    })?;
    let result = match receiver.recv() {
        Ok(None) => {
            std::fs::read(&path).map_err(|error| format!("failed to read the photo: {error}"))
        }
        Ok(Some(failure)) => Err(format!("failed to export the photo: {failure}")),
        Err(_) => Err("the photo export was cancelled".into()),
    };
    let _ = std::fs::remove_file(&path);
    result
}

fn media_access() -> &'static str {
    // SAFETY: a class method that only reads the current authorization and is callable from any thread
    match unsafe { PHPhotoLibrary::authorizationStatusForAccessLevel(PHAccessLevel::ReadWrite) } {
        PHAuthorizationStatus::Authorized => "granted",
        PHAuthorizationStatus::Limited => "limited",
        PHAuthorizationStatus::NotDetermined => "unasked",
        _ => "denied",
    }
}

#[derive(serde::Serialize)]
pub(crate) struct RecentMediaList {
    access: &'static str,
    items: Vec<RecentMedia>,
}

#[tauri::command]
pub(crate) async fn recent_media(limit: usize, request: bool) -> Result<RecentMediaList, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if request {
            // A refusal is reported through `access`, not as a failure.
            let _ = authorize_blocking(PHAccessLevel::ReadWrite);
        }
        Ok(RecentMediaList {
            access: media_access(),
            items: recent_media_blocking(limit)?,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn recent_media_thumbnail(
    id: String,
    size: f64,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || media_thumbnail_blocking(&id, size))
        .await
        .map_err(|error| error.to_string())?
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub(crate) async fn recent_media_file(id: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || media_file_blocking(&id))
        .await
        .map_err(|error| error.to_string())?
        .map(tauri::ipc::Response::new)
}

#[link(name = "AVFoundation", kind = "framework")]
unsafe extern "C" {}

fn h264_export(input: &std::path::Path, output: &std::path::Path) -> Result<(), String> {
    let source = NSURL::fileURLWithPath(&NSString::from_str(&input.to_string_lossy()));
    // SAFETY: no options are passed
    let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&source, None) };
    // SAFETY: a valid preset name, and the non-HEVC presets encode H.264
    let session = unsafe {
        AVAssetExportSession::exportSessionWithAsset_presetName(
            &asset,
            AVAssetExportPreset1920x1080,
        )
    }
    .ok_or("the video cannot be exported as H.264")?;
    // SAFETY: a framework constant
    let file_type = unsafe { AVFileTypeMPEG4 }.ok_or("MPEG-4 export is unavailable")?;
    let target = NSURL::fileURLWithPath(&NSString::from_str(&output.to_string_lossy()));
    // SAFETY: the session has not started
    unsafe { session.setOutputURL(Some(&target)) };
    // SAFETY: the session has not started
    unsafe { session.setOutputFileType(Some(file_type)) };
    // SAFETY: the session has not started
    unsafe { session.setShouldOptimizeForNetworkUse(true) };

    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    let sender = Mutex::new(Some(sender));
    let handler: RcBlock<dyn Fn()> = RcBlock::new(move || {
        if let Ok(mut sender) = sender.lock()
            && let Some(sender) = sender.take()
        {
            let _ = sender.send(());
        }
    });
    // SAFETY: the handler only sends on a Mutex-guarded channel, so it is sendable
    unsafe { session.exportAsynchronouslyWithCompletionHandler(&handler) };
    receiver
        .recv()
        .map_err(|_| "the video export was cancelled")?;
    // SAFETY: the export has finished
    if unsafe { session.status() } == AVAssetExportSessionStatus::Completed {
        return Ok(());
    }
    // SAFETY: the export has finished
    Err(unsafe { session.error() }.map_or_else(
        || "the video export failed".to_owned(),
        |error| error.localizedDescription().to_string(),
    ))
}

#[tauri::command]
pub(crate) async fn h264_from_hevc(
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("the video bytes must ride the request body".into());
    };
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let stem = std::env::temp_dir().join(format!(
            "sable-h264-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let input = stem.with_extension("mov");
        let output = stem.with_extension("mp4");
        let result = std::fs::write(&input, &bytes)
            .map_err(|error| format!("failed to stage the video: {error}"))
            .and_then(|()| h264_export(&input, &output))
            .and_then(|()| {
                std::fs::read(&output)
                    .map_err(|error| format!("failed to read the export: {error}"))
            });
        let _ = std::fs::remove_file(&input);
        let _ = std::fs::remove_file(&output);
        result.map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "tauri extracts command arguments by value"
)]
pub(crate) fn donate_sent_message(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(avatar) = request.body() else {
        return Err("the avatar bytes must ride the request body".into());
    };
    let user = crate::decode_header(&request, "user-id").ok_or("missing user-id")?;
    let room = crate::decode_header(&request, "room-id").ok_or("missing room-id")?;
    let name = crate::decode_header(&request, "name").ok_or("missing name")?;
    let avatar = avatar.clone();
    app.run_on_main_thread(move || {
        let Some(class) = AnyClass::get(c"SableConversations") else {
            log::warn!("conversation donation bridge is unavailable");
            return;
        };
        let avatar = (!avatar.is_empty()).then(|| NSData::with_bytes(&avatar));
        let (user, room, name) = (
            NSString::from_str(&user),
            NSString::from_str(&room),
            NSString::from_str(&name),
        );
        // SAFETY: SableConversations declares donateSentByUser:room:name:avatar: taking three NSStrings and a nullable NSData and returning void
        unsafe {
            let _: () = msg_send![class, donateSentByUser: &*user, room: &*room, name: &*name, avatar: avatar.as_deref()];
        }
    })
    .map_err(|error| error.to_string())
}

pub(crate) fn set_handoff_room(app: &tauri::AppHandle, room_id: Option<String>) {
    let published = app.run_on_main_thread(move || {
        let Some(class) = AnyClass::get(c"SableHandoff") else {
            log::warn!("handoff bridge is unavailable");
            return;
        };
        let room = room_id.as_deref().map(NSString::from_str);
        // SAFETY: SableHandoff declares setRoom: taking a nullable NSString and returning void
        unsafe {
            let _: () = msg_send![class, setRoom: room.as_deref()];
        }
    });
    if let Err(error) = published {
        log::warn!("could not publish the open room for handoff: {error}");
    }
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "tauri extracts command arguments by value"
)]
pub(crate) fn set_app_lock_cover(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    app.run_on_main_thread(move || {
        let Some(class) = AnyClass::get(c"SableAppLock") else {
            log::warn!("app lock cover is unavailable");
            return;
        };
        // SAFETY: SableAppLock declares setCovering: taking a BOOL and returning void
        unsafe {
            let _: () = msg_send![class, setCovering: enabled];
        }
    })
    .map_err(|error| error.to_string())
}

// WKWebView cannot hide the form accessory bar, so swap WKContentView's class for a subclass whose inputAccessoryView is nil.
const extern "C-unwind" fn input_accessory_view_nil(
    _this: &AnyObject,
    _cmd: Sel,
) -> *mut AnyObject {
    std::ptr::null_mut()
}

pub(crate) fn hide_form_accessory_bar(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        // SAFETY: with_webview runs on the main thread and inner() is the live WKWebView
        let webview: &AnyObject = unsafe { &*webview.inner().cast::<AnyObject>() };
        // SAFETY: WKWebView.scrollView is a non-nil UIScrollView
        let scroll_view: &AnyObject = unsafe { msg_send![webview, scrollView] };
        // SAFETY: UIView.subviews returns a non-nil NSArray
        let subviews: &AnyObject = unsafe { msg_send![scroll_view, subviews] };
        // SAFETY: NSArray.count returns NSUInteger
        let count: usize = unsafe { msg_send![subviews, count] };
        for index in 0..count {
            // SAFETY: index is below count, so objectAtIndex: returns a live element
            let subview: &AnyObject = unsafe { msg_send![subviews, objectAtIndex: index] };
            let class = subview.class();
            if !class.name().to_bytes().starts_with(b"WKContent") {
                continue;
            }
            let Ok(name) =
                CString::new(format!("{}_NoAccessoryBar", class.name().to_string_lossy()))
            else {
                continue;
            };
            // Registered once per process; a second window finds it by name.
            let subclass = if let Some(subclass) = AnyClass::get(&name) {
                subclass
            } else {
                let Some(mut builder) = ClassBuilder::new(&name, class) else {
                    continue;
                };
                // SAFETY: the function takes (self, _cmd) and returns an object pointer, matching the inputAccessoryView signature
                unsafe {
                    #[expect(
                        trivial_casts,
                        reason = "add_method needs a fn pointer, not the fn item"
                    )]
                    builder.add_method(
                        sel!(inputAccessoryView),
                        input_accessory_view_nil as extern "C-unwind" fn(_, _) -> _,
                    );
                }
                builder.register()
            };
            // SAFETY: subclass derives from the view's current class and adds no ivars, so the layout is unchanged
            unsafe { AnyObject::set_class(subview, subclass) };
        }
    });
}

const PREFER_60_FPS_FEATURE_KEY_BASE64: &str =
    "UHJlZmVyUGFnZVJlbmRlcmluZ1VwZGF0ZXNOZWFyNjBGUFNFbmFibGVk";
const FEATURES_SELECTOR_BASE64: &str = "X2ZlYXR1cmVz";
const SET_ENABLED_FOR_FEATURE_SELECTOR_BASE64: &str = "X3NldEVuYWJsZWQ6Zm9yRmVhdHVyZTo=";
const FEATURE_KEY_SELECTOR_BASE64: &str = "a2V5";

fn decode_private_name(encoded: &str) -> Option<String> {
    let bytes = STANDARD.decode(encoded).ok()?;
    String::from_utf8(bytes).ok()
}

fn private_selector(encoded: &str) -> Option<Sel> {
    let name = CString::new(decode_private_name(encoded)?).ok()?;
    Some(Sel::register(&name))
}

pub(crate) fn render_at_display_rate(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        let (
            Some(features_selector),
            Some(set_enabled_selector),
            Some(key_selector),
            Some(feature_key),
        ) = (
            private_selector(FEATURES_SELECTOR_BASE64),
            private_selector(SET_ENABLED_FOR_FEATURE_SELECTOR_BASE64),
            private_selector(FEATURE_KEY_SELECTOR_BASE64),
            decode_private_name(PREFER_60_FPS_FEATURE_KEY_BASE64),
        )
        else {
            return;
        };
        let class = objc2::class!(WKPreferences);
        if class.class_method(features_selector).is_none()
            || !class.responds_to(set_enabled_selector)
        {
            return;
        }
        // SAFETY: with_webview runs on the main thread and inner() is the live WKWebView
        let webview: &AnyObject = unsafe { &*webview.inner().cast::<AnyObject>() };
        // SAFETY: WKWebView.configuration returns a non-nil WKWebViewConfiguration
        let configuration: &AnyObject = unsafe { msg_send![webview, configuration] };
        // SAFETY: WKWebViewConfiguration.preferences returns the non-nil WKPreferences the page reads
        let preferences: &AnyObject = unsafe { msg_send![configuration, preferences] };
        // SAFETY: +[WKPreferences _features] returns a non-nil NSArray of _WKFeature, checked above
        let features: &NSArray<AnyObject> = unsafe { class.send_message(features_selector, ()) };
        for feature in features.to_vec() {
            // SAFETY: _WKFeature.key returns the non-nil preference key NSString
            let key: &NSString = unsafe { (&*feature).send_message(key_selector, ()) };
            if key.to_string() == feature_key {
                // SAFETY: _setEnabled:forFeature: takes (BOOL, _WKFeature) and returns void, checked above
                unsafe {
                    let _: () = preferences
                        .send_message(set_enabled_selector, (objc2::runtime::Bool::NO, &*feature));
                }
                return;
            }
        }
    });
}

/// `WKWebView` can leave part of the page unpainted after the keyboard hides until it is laid out again.
pub(crate) fn relayout_on_keyboard_hide(window: &tauri::WebviewWindow) {
    let window = window.clone();
    // SAFETY: UIKit notification names are immutable constants initialized when the framework loads
    let name = unsafe { UIKeyboardDidHideNotification };
    observe_notification(name, move || {
        let window = window.clone();
        // Dropping the webview resigns first responder and posts this notification synchronously
        // while tauri holds its window map, so with_webview has to wait for the next main loop turn.
        let block = RcBlock::new(move || {
            let _ = window.with_webview(|webview| {
                // SAFETY: with_webview runs on the main thread and inner() is the live WKWebView
                let webview: &AnyObject = unsafe { &*webview.inner().cast::<AnyObject>() };
                // SAFETY: setNeedsLayout takes no arguments and returns void
                let _: () = unsafe { msg_send![webview, setNeedsLayout] };
            });
        });
        // SAFETY: +mainQueue returns the non-nil main NSOperationQueue
        let queue: &AnyObject = unsafe { msg_send![objc2::class!(NSOperationQueue), mainQueue] };
        // SAFETY: addOperationWithBlock: takes a block returning void, copies it and runs it later on the main queue
        let _: () = unsafe { msg_send![queue, addOperationWithBlock: &*block] };
    });
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "tauri extracts command arguments by value"
)]
pub(crate) fn set_system_bars_hidden(
    window: tauri::WebviewWindow,
    hidden: bool,
) -> Result<(), String> {
    window
        .with_webview(move |webview| {
            // SAFETY: with_webview runs on the main thread and view_controller() is the live UIViewController
            let controller: &AnyObject = unsafe { &*webview.view_controller().cast::<AnyObject>() };
            // SAFETY: UIViewController declares setPrefersStatusBarHidden: taking a BOOL
            let _: () = unsafe { msg_send![controller, setPrefersStatusBarHidden: hidden] };
            // SAFETY: UIViewController declares setPrefersHomeIndicatorAutoHidden: taking a BOOL
            let _: () = unsafe { msg_send![controller, setPrefersHomeIndicatorAutoHidden: hidden] };
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "tauri extracts command arguments by value"
)]
pub(crate) fn set_keep_screen_on(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    window
        .with_webview(move |_| {
            // SAFETY: with_webview runs on the main thread and UIApplication declares setIdleTimerDisabled: taking a BOOL
            let _: () = unsafe { msg_send![shared_application(), setIdleTimerDisabled: on] };
        })
        .map_err(|error| error.to_string())
}

#[link(name = "UIKit", kind = "framework")]
unsafe extern "C" {
    static UIBackgroundTaskInvalid: usize;
    static UIApplicationWillResignActiveNotification: &'static NSString;
    static UIApplicationDidEnterBackgroundNotification: &'static NSString;
    static UIApplicationWillEnterForegroundNotification: &'static NSString;
    static UIApplicationDidBecomeActiveNotification: &'static NSString;
    static UIApplicationWillTerminateNotification: &'static NSString;
    static UIKeyboardDidHideNotification: &'static NSString;
}

const UI_APPLICATION_STATE_BACKGROUND: isize = 2;

/// A push or call wake launches the app here without it ever resigning active.
pub(crate) fn in_background() -> bool {
    // SAFETY: UIApplication.applicationState returns a UIApplicationState (NSInteger)
    let state: isize = unsafe { msg_send![shared_application(), applicationState] };
    state == UI_APPLICATION_STATE_BACKGROUND
}

#[derive(Clone, Copy)]
pub(crate) enum Lifecycle {
    ResignActive,
    EnterBackground,
    EnterForeground,
    BecomeActive,
    SystemCallPending,
    SystemCallSettled,
    SystemAnswerExpired,
}

/// tao's `Focused` follows the key window, which also changes in the background.
pub(crate) fn observe_lifecycle(handler: impl Fn(Lifecycle) + 'static) {
    let handler = std::rc::Rc::new(handler);
    // SAFETY: UIKit notification names are immutable constants initialized when the framework loads
    let observed = unsafe {
        [
            (
                UIApplicationWillResignActiveNotification,
                Lifecycle::ResignActive,
            ),
            (
                UIApplicationDidEnterBackgroundNotification,
                Lifecycle::EnterBackground,
            ),
            (
                UIApplicationWillEnterForegroundNotification,
                Lifecycle::EnterForeground,
            ),
            (
                UIApplicationDidBecomeActiveNotification,
                Lifecycle::BecomeActive,
            ),
            (
                objc2_foundation::ns_string!("LivekitMobileSystemCallPending"),
                Lifecycle::SystemCallPending,
            ),
            (
                objc2_foundation::ns_string!("LivekitMobileSystemCallSettled"),
                Lifecycle::SystemCallSettled,
            ),
            (
                objc2_foundation::ns_string!("LivekitMobileSystemAnswerExpired"),
                Lifecycle::SystemAnswerExpired,
            ),
        ]
    };
    for (name, change) in observed {
        let handler = handler.clone();
        observe_notification(name, move || (*handler)(change));
    }
}

/// On a Mac, `AppKit` lays the window out again after termination, which makes tao panic.
/// Register from the exit event so that Sentry's observer records the clean exit first.
pub(crate) fn observe_termination(handler: impl Fn() + 'static) {
    // SAFETY: UIKit notification names are immutable constants initialized when the framework loads
    observe_notification(unsafe { UIApplicationWillTerminateNotification }, handler);
}

fn observe_notification(name: &NSString, handler: impl Fn() + 'static) {
    // SAFETY: +defaultCenter returns the non-nil shared NSNotificationCenter
    let center: &AnyObject =
        unsafe { msg_send![objc2::class!(NSNotificationCenter), defaultCenter] };
    // SAFETY: +mainQueue returns the non-nil main NSOperationQueue
    let queue: &AnyObject = unsafe { msg_send![objc2::class!(NSOperationQueue), mainQueue] };
    let block = RcBlock::new(move |_: *mut AnyObject| handler());
    // SAFETY: addObserverForName:object:queue:usingBlock: takes (NSString, nil, NSOperationQueue, block) and returns a retained observer, the block is copied and the handler is only run on the main queue
    let _: Retained<AnyObject> = unsafe {
        msg_send![center,
            addObserverForName: name,
            object: std::ptr::null::<AnyObject>(),
            queue: queue,
            usingBlock: &*block
        ]
    };
}

/// iOS kills a process suspended mid-write to the App Group stores.
pub(crate) struct BackgroundTask(Arc<AtomicUsize>);

impl BackgroundTask {
    pub(crate) fn is_active(&self) -> bool {
        // SAFETY: UIBackgroundTaskInvalid is an immutable constant initialized when UIKit loads
        self.0.load(Ordering::SeqCst) != unsafe { UIBackgroundTaskInvalid }
    }

    /// Call on the main thread so the expiration handler cannot run before the identifier is stored.
    pub(crate) fn begin(name: &str) -> Self {
        Self::start(name, |task| move || end_background_task(&task))
    }

    /// Ending the task on expiry would let iOS suspend the app before the stores close.
    pub(crate) fn begin_until_dropped(name: &str, on_expiry: impl Fn() + 'static) -> Self {
        Self::start(name, |_| on_expiry)
    }

    fn start<F: Fn() + 'static>(name: &str, on_expiry: impl FnOnce(Arc<AtomicUsize>) -> F) -> Self {
        // SAFETY: UIBackgroundTaskInvalid is an immutable constant initialized when UIKit loads
        let task = Arc::new(AtomicUsize::new(unsafe { UIBackgroundTaskInvalid }));
        let handler = RcBlock::new(on_expiry(task.clone()));
        let name = NSString::from_str(name);
        // SAFETY: beginBackgroundTaskWithName:expirationHandler: takes (NSString, void block) and returns a UIBackgroundTaskIdentifier (NSUInteger), the block is copied
        let identifier: usize = unsafe {
            msg_send![shared_application(), beginBackgroundTaskWithName: &*name, expirationHandler: &*handler]
        };
        task.store(identifier, Ordering::SeqCst);
        Self(task)
    }
}

impl Drop for BackgroundTask {
    fn drop(&mut self) {
        end_background_task(&self.0);
    }
}

fn shared_application() -> &'static AnyObject {
    // SAFETY: +sharedApplication returns the non-nil singleton, which lives for the whole process
    unsafe { msg_send![objc2::class!(UIApplication), sharedApplication] }
}

fn end_background_task(task: &AtomicUsize) {
    // SAFETY: UIBackgroundTaskInvalid is an immutable constant initialized when UIKit loads
    let invalid = unsafe { UIBackgroundTaskInvalid };
    let identifier = task.swap(invalid, Ordering::SeqCst);
    if identifier != invalid {
        // SAFETY: identifier came from beginBackgroundTask and the swap above ensures it is ended only once
        let _: () = unsafe { msg_send![shared_application(), endBackgroundTask: identifier] };
    }
}

#[link(name = "AudioToolbox", kind = "framework")]
unsafe extern "C" {
    fn AudioServicesCreateSystemSoundID(url: &NSURL, sound: *mut u32) -> i32;
    fn AudioServicesPlaySystemSound(sound: u32);
}

#[tauri::command]
pub(crate) fn play_notification_chime() -> Result<(), String> {
    static CHIME: OnceLock<Result<u32, String>> = OnceLock::new();
    let sound = CHIME
        .get_or_init(|| {
            let url = objc2_foundation::NSBundle::mainBundle()
                .URLForResource_withExtension(
                    Some(&NSString::from_str("msg")),
                    Some(&NSString::from_str("caf")),
                )
                .ok_or_else(|| "msg.caf is missing from the app bundle".to_owned())?;
            let mut sound = 0;
            // SAFETY: NSURL is toll-free bridged to CFURL and `sound` is a valid out pointer
            let status = unsafe { AudioServicesCreateSystemSoundID(&url, &raw mut sound) };
            if status == 0 {
                Ok(sound)
            } else {
                Err(format!("AudioServicesCreateSystemSoundID: {status}"))
            }
        })
        .clone()?;
    // SAFETY: the sound came from AudioServicesCreateSystemSoundID and is never disposed
    unsafe { AudioServicesPlaySystemSound(sound) };
    Ok(())
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "tauri extracts command arguments by value"
)]
pub(crate) fn haptic_feedback(app: tauri::AppHandle, strong: bool) -> Result<(), String> {
    app.run_on_main_thread(move || {
        // SAFETY: +alloc returns a fresh allocation that is initialized exactly once below
        let allocated: objc2::rc::Allocated<AnyObject> =
            unsafe { msg_send![objc2::class!(UIImpactFeedbackGenerator), alloc] };
        // SAFETY: initWithStyle: takes a UIImpactFeedbackStyle (NSInteger) and runs on the main thread as UIKit requires
        let generator: Retained<AnyObject> =
            unsafe { msg_send![allocated, initWithStyle: isize::from(strong)] };
        // SAFETY: impactOccurred takes no arguments and returns void
        let _: () = unsafe { msg_send![&*generator, impactOccurred] };
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "tauri extracts command arguments by value"
)]
pub(crate) fn set_badge_count(app: tauri::AppHandle, count: isize) -> Result<(), String> {
    app.run_on_main_thread(move || {
        let Some(class) = AnyClass::get(c"UNUserNotificationCenter") else {
            return;
        };
        // setBadgeCount:withCompletionHandler: is iOS 16+, and the app still supports 15.
        if !class.responds_to(sel!(setBadgeCount:withCompletionHandler:)) {
            // SAFETY: applicationIconBadgeNumber is an NSInteger property on the main-thread UIApplication
            let _: () =
                unsafe { msg_send![shared_application(), setApplicationIconBadgeNumber: count] };
            return;
        }
        // SAFETY: +currentNotificationCenter returns the non-nil singleton
        let center: &AnyObject = unsafe { msg_send![class, currentNotificationCenter] };
        let done = RcBlock::new(|error: *mut AnyObject| {
            if !error.is_null() {
                log::warn!("setting the badge count failed");
            }
        });
        // SAFETY: setBadgeCount:withCompletionHandler: takes an NSInteger and a (NSError *) block, which the callee copies
        let _: () =
            unsafe { msg_send![center, setBadgeCount: count, withCompletionHandler: &*done] };
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
#[expect(
    deprecated,
    reason = "MKReverseGeocodingRequest needs iOS 26 and the app supports 15.4"
)]
pub(crate) async fn reverse_geocode(
    app: tauri::AppHandle,
    latitude: f64,
    longitude: f64,
) -> Result<Option<String>, String> {
    use objc2::AllocAnyThread;
    use objc2_core_location::{CLGeocoder, CLLocation, CLPlacemark};

    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        // SAFETY: +new takes no arguments
        let geocoder = unsafe { CLGeocoder::new() };
        // SAFETY: the allocation is fresh and initialized once with two scalars
        let location = unsafe {
            CLLocation::initWithLatitude_longitude(CLLocation::alloc(), latitude, longitude)
        };
        let sender = Mutex::new(Some(sender));
        // Keeps the geocoder alive until CoreLocation answers.
        let keep = geocoder.clone();
        let completion = RcBlock::new(
            move |placemarks: *mut NSArray<CLPlacemark>, _error: *mut NSError| {
                let _ = &keep;
                // SAFETY: CoreLocation hands a valid array or nil, alive for the handler's duration
                let label = unsafe { placemarks.as_ref() }
                    .and_then(NSArray::firstObject)
                    .and_then(|placemark| placemark_label(&placemark));
                if let Ok(mut sender) = sender.lock()
                    && let Some(sender) = sender.take()
                {
                    let _ = sender.send(label);
                }
            },
        );
        // SAFETY: the block matches CLGeocodeCompletionHandler and CoreLocation copies it
        unsafe {
            geocoder
                .reverseGeocodeLocation_completionHandler(&location, RcBlock::as_ptr(&completion));
        }
    })
    .map_err(|error| error.to_string())?;
    receiver
        .await
        .map_err(|_| "geocoder dropped the request".into())
}

#[expect(deprecated, reason = "CLPlacemark is what CLGeocoder returns")]
fn placemark_label(placemark: &objc2_core_location::CLPlacemark) -> Option<String> {
    // SAFETY: plain property getters on a live placemark
    let place = unsafe { placemark.areasOfInterest() }.and_then(|areas| areas.firstObject());
    // SAFETY: as above
    let name = unsafe { placemark.name() };
    // SAFETY: as above
    let locality = unsafe { placemark.locality() };
    let primary = place.or(name).map(|text| text.to_string())?;
    Some(match locality.map(|text| text.to_string()) {
        Some(locality) if !primary.contains(&locality) => format!("{primary}, {locality}"),
        _ => primary,
    })
}

#[derive(serde::Serialize)]
pub(crate) struct Place {
    label: String,
    latitude: f64,
    longitude: f64,
}

#[tauri::command]
#[expect(
    deprecated,
    reason = "MKLocalSearch would need MapKit bindings and the app supports 15.4"
)]
pub(crate) async fn search_places(
    app: tauri::AppHandle,
    query: String,
) -> Result<Vec<Place>, String> {
    use objc2_core_location::{CLGeocoder, CLPlacemark};

    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        // SAFETY: +new takes no arguments
        let geocoder = unsafe { CLGeocoder::new() };
        let sender = Mutex::new(Some(sender));
        // Keeps the geocoder alive until CoreLocation answers.
        let keep = geocoder.clone();
        let completion = RcBlock::new(
            move |placemarks: *mut NSArray<CLPlacemark>, _error: *mut NSError| {
                let _ = &keep;
                // SAFETY: CoreLocation hands a valid array or nil, alive for the handler's duration
                let places = unsafe { placemarks.as_ref() }
                    .map(|placemarks| {
                        placemarks
                            .iter()
                            .filter_map(|placemark| place(&placemark))
                            .collect()
                    })
                    .unwrap_or_default();
                if let Ok(mut sender) = sender.lock()
                    && let Some(sender) = sender.take()
                {
                    let _ = sender.send(places);
                }
            },
        );
        let query = NSString::from_str(&query);
        // SAFETY: the block matches CLGeocodeCompletionHandler and CoreLocation copies it
        unsafe {
            geocoder.geocodeAddressString_completionHandler(&query, RcBlock::as_ptr(&completion));
        }
    })
    .map_err(|error| error.to_string())?;
    receiver
        .await
        .map_err(|_| "geocoder dropped the request".into())
}

#[expect(deprecated, reason = "CLPlacemark is what CLGeocoder returns")]
fn place(placemark: &objc2_core_location::CLPlacemark) -> Option<Place> {
    // SAFETY: plain property getter on a live placemark
    let location = unsafe { placemark.location() }?;
    // SAFETY: plain property getter on a live location
    let coordinate = unsafe { location.coordinate() };
    Some(Place {
        label: placemark_label(placemark)?,
        latitude: coordinate.latitude,
        longitude: coordinate.longitude,
    })
}
