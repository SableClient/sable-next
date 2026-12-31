//! The RPC surface: one `Handler` per method, grouped by domain. A wire call
//! is `"<domain>.<method>"` with JSON params; Rust callers use `Core::run`.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::value::RawValue;
use web_time::Instant;

use crate::protocol::{RpcCode, RpcError};
use crate::{Core, SignedIn};

/// Registers a domain's methods by wire name; `user_profile` is handled by `UserProfileParams`.
macro_rules! domain {
    ($($method:ident),* $(,)?) => {
        pastey::paste! {
            pub(super) fn call<'a>(
                core: &'a std::sync::Arc<crate::Core>,
                method: &str,
                params: &'a str,
            ) -> Option<super::Reply<'a>> {
                Some(match method {
                    $(stringify!($method) => {
                        Box::pin(super::invoke::<[<$method:camel Params>]>(core, params))
                    })*
                    _ => return None,
                })
            }

            #[cfg(feature = "typegen")]
            pub(super) fn routes(types: &mut specta::Types) -> Vec<super::Route> {
                vec![$(super::Route::new::<[<$method:camel Params>]>(stringify!($method), types)),*]
            }
        }
    };
}

macro_rules! domains {
    ($($domain:ident),* $(,)?) => {
        fn route<'a>(
            core: &'a Arc<Core>,
            domain: &str,
            method: &str,
            params: &'a str,
        ) -> Option<Reply<'a>> {
            match domain {
                $(stringify!($domain) => $domain::call(core, method, params),)*
                _ => None,
            }
        }

        /// Every method by domain, for the TypeScript router.
        #[cfg(feature = "typegen")]
        pub fn routes(types: &mut specta::Types) -> Vec<(&'static str, Vec<Route>)> {
            vec![$((stringify!($domain), $domain::routes(types))),*]
        }
    };
}

pub mod account;
pub mod auth;
pub mod calendar;
pub mod calls;
pub mod encryption;
pub mod live_location;
pub mod members;
pub mod messages;
pub mod notifications;
pub mod packs;
pub mod personas;
pub mod push;
pub mod room_state;
pub mod rooms;
pub mod rtc;
pub mod search;
pub mod session;
pub mod spaces;
pub mod tasks;
pub mod timeline;
pub mod widgets;

domains! {
    account,
    auth,
    calendar,
    calls,
    encryption,
    live_location,
    members,
    messages,
    notifications,
    packs,
    personas,
    push,
    room_state,
    rooms,
    rtc,
    search,
    session,
    spaces,
    tasks,
    timeline,
    widgets,
}

/// Raw JSON relayed as is; `unknown` in TypeScript.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
#[serde(transparent)]
pub struct Json(pub serde_json::Value);

/// One RPC method: its params are `Self`, its result `Self::Ok`.
pub trait Handler: DeserializeOwned {
    type Ok: Serialize;

    fn run(self, core: &Arc<Core>) -> impl Future<Output = Result<Self::Ok, RpcError>>;
}

/// A method of the signed-in account. It runs to completion on the session it started with, so a
/// switch never cuts its server writes in half.
pub trait SessionHandler: DeserializeOwned {
    type Ok: Serialize;

    /// For long reads only: they stop with `NotLoggedIn` once their session ends.
    const ENDS_WITH_SESSION: bool = false;

    const FOREGROUND: bool = false;

    fn run(self, session: &SignedIn) -> impl Future<Output = Result<Self::Ok, RpcError>>;
}

impl<H: SessionHandler> Handler for H {
    type Ok = H::Ok;

    async fn run(self, core: &Arc<Core>) -> Result<Self::Ok, RpcError> {
        let session = core.signed_in()?;
        let _operation = session.begin_operation();
        let _foreground = H::FOREGROUND.then(|| core.begin_foreground_work());
        if !H::ENDS_WITH_SESSION {
            return session
                .until_discarded(SessionHandler::run(self, &session))
                .await
                .unwrap_or_else(|| Err(RpcCode::NotLoggedIn.into()));
        }
        session
            .until_ended(SessionHandler::run(self, &session))
            .await
            .unwrap_or_else(|| Err(RpcCode::NotLoggedIn.into()))
    }
}

#[cfg(feature = "typegen")]
pub struct Route {
    pub method: &'static str,
    pub params: specta::datatype::DataType,
    pub ok: specta::datatype::DataType,
}

#[cfg(feature = "typegen")]
impl Route {
    fn new<H>(method: &'static str, types: &mut specta::Types) -> Self
    where
        H: Handler + specta::Type,
        H::Ok: specta::Type,
    {
        Self {
            method,
            params: <H as specta::Type>::definition(types),
            ok: <H::Ok as specta::Type>::definition(types),
        }
    }
}

type Reply<'a> = matrix_sdk_common::BoxFuture<'a, Result<Box<RawValue>, RpcError>>;

const SLOW_CALL: Duration = Duration::from_secs(2);

async fn invoke<H: Handler>(core: &Arc<Core>, params: &str) -> Result<Box<RawValue>, RpcError> {
    let handler: H = serde_json::from_str(params)
        .map_err(|error| core.failed_with(std::any::type_name::<H>(), &error))?;
    let ok = handler.run(core).await?;
    serde_json::value::to_raw_value(&ok).map_err(|error| core.failed_with("call", &error))
}

async fn timed<T>(
    method: &str,
    call: impl Future<Output = Result<T, RpcError>>,
) -> Result<T, RpcError> {
    let started = Instant::now();
    let result = call.await;
    let elapsed = started.elapsed();
    let elapsed_ms = u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX);
    match &result {
        Ok(_) if elapsed >= SLOW_CALL => {
            tracing::info!(method, elapsed_ms, "slow call finished");
        }
        Ok(_) => tracing::debug!(method, elapsed_ms, "call finished"),
        Err(error) => tracing::debug!(method, elapsed_ms, ?error, "call failed"),
    }
    result
}

impl Core {
    /// Runs `"<domain>.<method>"` on JSON params and returns the JSON result.
    /// Logs the method name without its params.
    ///
    /// # Errors
    ///
    /// `Unsupported` for an unknown method, otherwise the handler's error.
    pub async fn call(
        self: &Arc<Self>,
        method: &str,
        params: &str,
    ) -> Result<Box<RawValue>, RpcError> {
        if self.shut_down.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(RpcCode::Unavailable.into());
        }
        let Some((domain, name)) = method.split_once('.') else {
            return Err(RpcCode::Unsupported.into());
        };
        self.wait_for_stores().await;
        let span = tracing::info_span!("rpc", method);
        tracing::Instrument::instrument(
            timed(method, async {
                match route(self, domain, name, params) {
                    Some(reply) => reply.await,
                    None => Err(RpcCode::Unsupported.into()),
                }
            }),
            span,
        )
        .await
    }

    /// Runs a handler directly, for callers on the Rust side.
    ///
    /// # Errors
    ///
    /// `Unavailable` after shutdown, otherwise the handler's error.
    pub async fn run<H: Handler>(self: &Arc<Self>, handler: H) -> Result<H::Ok, RpcError> {
        if self.shut_down.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(RpcCode::Unavailable.into());
        }
        self.wait_for_stores().await;
        timed(std::any::type_name::<H>(), Box::pin(handler.run(self))).await
    }
}
