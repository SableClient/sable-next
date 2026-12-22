use std::borrow::Cow;
use std::collections::HashMap;

use futures_util::StreamExt;
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi_derive::napi;
use serde_json::json;
use tokio::sync::OnceCell;
use zbus::{Connection, proxy::CacheProperties, zvariant::Value};

use super::Callback;

const DEFAULT_ACTION: &str = "default";
const URGENCY_NORMAL: u8 = 1;

#[zbus::proxy(
    interface = "org.freedesktop.Notifications",
    default_service = "org.freedesktop.Notifications",
    default_path = "/org/freedesktop/Notifications"
)]
trait Notifications {
    #[expect(
        clippy::too_many_arguments,
        reason = "the signature is fixed by the Desktop Notifications Specification"
    )]
    fn notify(
        &self,
        app_name: &str,
        replaces_id: u32,
        app_icon: &str,
        summary: &str,
        body: &str,
        actions: &[&str],
        hints: HashMap<&str, &Value<'_>>,
        expire_timeout: i32,
    ) -> zbus::Result<u32>;

    fn close_notification(&self, id: u32) -> zbus::Result<()>;

    fn get_capabilities(&self) -> zbus::Result<Vec<String>>;

    #[zbus(signal)]
    fn action_invoked(&self, id: u32, action_key: &str) -> zbus::Result<()>;

    #[zbus(signal)]
    fn notification_closed(&self, id: u32, reason: u32) -> zbus::Result<()>;

    #[zbus(property)]
    fn inhibited(&self) -> zbus::Result<bool>;
}

struct Session {
    connection: Connection,
    server_plays_sound: bool,
    server_reads_markup: bool,
}

static SESSION: OnceCell<Session> = OnceCell::const_new();

async fn proxy(connection: &Connection) -> zbus::Result<NotificationsProxy<'_>> {
    NotificationsProxy::builder(connection)
        .cache_properties(CacheProperties::No)
        .build()
        .await
}

async fn session() -> zbus::Result<&'static Session> {
    SESSION
        .get_or_try_init(|| async {
            let connection = Connection::session().await?;
            let capabilities = proxy(&connection).await?.get_capabilities().await?;
            let offers = |name| capabilities.iter().any(|capability| capability == name);
            Ok(Session {
                server_plays_sound: offers("sound"),
                server_reads_markup: offers("body-markup"),
                connection,
            })
        })
        .await
}

fn failed(error: &zbus::Error) -> napi::Error {
    napi::Error::from_reason(error.to_string())
}

fn plain_body(body: &str, server_reads_markup: bool) -> Cow<'_, str> {
    if !server_reads_markup {
        return Cow::Borrowed(body);
    }
    Cow::Owned(
        body.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;"),
    )
}

fn hints<'a>(app_id: &'a str, sound: Option<&'a str>) -> HashMap<&'static str, Value<'a>> {
    let mut hints = HashMap::from([
        ("desktop-entry", Value::from(app_id)),
        ("urgency", Value::U8(URGENCY_NORMAL)),
    ]);
    match sound {
        Some(path) => hints.insert("sound-file", Value::from(path)),
        None => hints.insert("suppress-sound", Value::Bool(true)),
    };
    hints
}

#[napi(object)]
pub struct NotificationRequest {
    pub app_name: String,
    pub app_id: String,
    pub title: String,
    pub body: String,
    pub icon: Option<String>,
    pub sound: Option<String>,
}

#[napi(object)]
pub struct ShownNotification {
    pub id: u32,
    pub plays_sound: bool,
}

#[napi]
pub async fn show_notification(request: NotificationRequest) -> napi::Result<ShownNotification> {
    let session = session().await.map_err(|error| failed(&error))?;
    let plays_sound = session.server_plays_sound && request.sound.is_some();
    let sound = request.sound.as_deref().filter(|_| plays_sound);
    let hints = hints(&request.app_id, sound);
    let id = proxy(&session.connection)
        .await
        .map_err(|error| failed(&error))?
        .notify(
            &request.app_name,
            0,
            request.icon.as_deref().unwrap_or_default(),
            &request.title,
            &plain_body(&request.body, session.server_reads_markup),
            &[DEFAULT_ACTION, ""],
            hints.iter().map(|(&name, value)| (name, value)).collect(),
            -1,
        )
        .await
        .map_err(|error| failed(&error))?;
    Ok(ShownNotification { id, plays_sound })
}

#[napi]
pub async fn close_notification(id: u32) -> napi::Result<()> {
    let session = session().await.map_err(|error| failed(&error))?;
    proxy(&session.connection)
        .await
        .map_err(|error| failed(&error))?
        .close_notification(id)
        .await
        .map_err(|error| failed(&error))
}

#[napi]
pub async fn notifications_inhibited() -> bool {
    let Ok(session) = session().await else {
        return false;
    };
    let Ok(proxy) = proxy(&session.connection).await else {
        return false;
    };
    proxy.inhibited().await.unwrap_or(false)
}

#[napi]
pub fn watch_notification_events(notify: Callback) {
    napi::bindgen_prelude::spawn(async move {
        if let Err(error) = watch(&notify).await {
            tracing::warn!(%error, "desktop notification events unavailable");
        }
    });
}

async fn watch(notify: &Callback) -> zbus::Result<()> {
    let session = session().await?;
    let proxy = proxy(&session.connection).await?;
    let mut actions = proxy.receive_action_invoked().await?;
    let mut closed = proxy.receive_notification_closed().await?;
    loop {
        let event = tokio::select! {
            Some(signal) = actions.next() => {
                let args = signal.args()?;
                (args.action_key == DEFAULT_ACTION).then(|| json!({"id": args.id, "event": "clicked"}))
            }
            Some(signal) = closed.next() => {
                Some(json!({"id": signal.args()?.id, "event": "closed"}))
            }
            else => return Ok(()),
        };
        if let Some(event) = event {
            notify.call(event.to_string(), ThreadsafeFunctionCallMode::NonBlocking);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sound_names_its_file() {
        let hints = hints("moe.sable.client", Some("/data/notification-sound.wav"));
        assert_eq!(
            hints["sound-file"],
            Value::from("/data/notification-sound.wav")
        );
        assert_eq!(hints["desktop-entry"], Value::from("moe.sable.client"));
        assert!(!hints.contains_key("suppress-sound"));
    }

    #[test]
    fn a_body_is_escaped_only_for_a_server_that_reads_markup() {
        let body = "<b>1 & 2</b>";
        assert_eq!(plain_body(body, true), "&lt;b&gt;1 &amp; 2&lt;/b&gt;");
        assert_eq!(plain_body(body, false), body);
    }

    #[test]
    fn no_sound_keeps_the_server_quiet() {
        let hints = hints("moe.sable.client", None);
        assert_eq!(hints["suppress-sound"], Value::Bool(true));
        assert!(!hints.contains_key("sound-file"));
    }
}
