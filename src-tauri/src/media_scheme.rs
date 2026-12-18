use sable_core::{protocol::RpcError, served_media::RegisteredMedia};
use tauri::{
    Manager, Runtime, State, UriSchemeContext, UriSchemeResponder,
    http::{Request, Response, StatusCode},
};

use crate::AppState;

pub(crate) const MEDIA_URI_SCHEME: &str = "sable-media";

#[tauri::command]
pub(crate) async fn media_url(
    state: State<'_, AppState>,
    source: String,
    width: u32,
    height: u32,
    mime: Option<String>,
) -> Result<RegisteredMedia, RpcError> {
    state.core.register_media(source, width, height, mime).await
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "tauri hands the handler both by value"
)]
pub(crate) fn respond<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let core = ctx.app_handle().state::<AppState>().core.clone();
    let handle = request.uri().path().trim_start_matches('/').to_owned();
    tauri::async_runtime::spawn(async move {
        let response = match core.served_media(&handle).await {
            Ok(Some(served)) => {
                let mut response = Response::builder();
                for (name, value) in served.headers {
                    response = response.header(name, value);
                }
                response.body(served.bytes)
            }
            Ok(None) => status(StatusCode::NOT_FOUND),
            Err(error) => {
                log::debug!("media for the web view failed: {error:?}");
                status(StatusCode::BAD_GATEWAY)
            }
        };
        responder.respond(response.unwrap_or_else(|_| Response::new(Vec::new())));
    });
}

fn status(status: StatusCode) -> Result<Response<Vec<u8>>, tauri::http::Error> {
    Response::builder()
        .status(status)
        .header("access-control-allow-origin", "*")
        .body(Vec::new())
}
