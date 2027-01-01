use std::sync::Arc;
use std::time::Duration;

use backon::{ExponentialBuilder, Retryable};
use matrix_sdk::executor::{AbortOnDrop, JoinHandleExt as _, spawn};
use matrix_sdk::ruma::api::client::delayed_events::update_delayed_event::UpdateAction;
use matrix_sdk::ruma::api::error::ErrorKind;
use matrix_sdk::ruma::events::StateEventType;
use matrix_sdk::ruma::events::call::member::CallMemberStateKey;
use matrix_sdk::{Client, Room};
use tokio::sync::{Mutex, Notify};

use crate::CallMode;
use crate::membership::{self, CallMember};
use crate::sticky;

pub(crate) const HANGUP_DELAY: Duration = Duration::from_secs(20);
const HANGUP_POSTPONE_INTERVAL: Duration = Duration::from_secs(5);
const HANGUP_RETRY: ExponentialBuilder = ExponentialBuilder::new()
    .with_min_delay(Duration::from_secs(1))
    .without_max_times()
    .with_total_delay(Some(Duration::from_secs(12)));

pub(crate) type Task = AbortOnDrop<()>;

pub(crate) enum DelayState {
    Armed(String),
    Unscheduled,
    Lost,
    Left,
}

impl DelayState {
    pub(crate) fn shared(id: Option<String>) -> Arc<Mutex<Self>> {
        Arc::new(Mutex::new(id.map_or(Self::Unscheduled, Self::Armed)))
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Postponed {
    Restarted,
    Gone,
    Unreachable,
}

async fn supported(client: &Client) -> bool {
    client
        .unstable_features()
        .await
        .inspect_err(|error| tracing::warn!("could not read the server features: {error}"))
        .is_ok_and(|features| {
            features.iter().any(|feature| {
                ["org.matrix.msc4140", "org.matrix.msc4140.stable"].contains(&feature.as_str())
            })
        })
}

pub(crate) async fn fire(client: &Client, delay_id: &str) -> bool {
    client
        .update_delayed_event(delay_id.to_owned(), UpdateAction::Send, None)
        .await
        .inspect_err(|error| tracing::warn!("could not send the delayed call leave: {error}"))
        .is_ok()
}

pub(crate) async fn cancel(client: &Client, delay_id: &str) -> bool {
    client
        .update_delayed_event(delay_id.to_owned(), UpdateAction::Cancel, None)
        .await
        .inspect_err(|error| tracing::debug!("could not cancel the delayed leave: {error}"))
        .is_ok()
}

pub(crate) async fn schedule(room: &Room, own: &CallMember) -> Option<String> {
    if !supported(&room.client()).await {
        return None;
    }
    if own.mode == CallMode::Matrix2 {
        return send_sticky_leave(room, own)
            .await
            .inspect_err(|error| tracing::warn!(?error, "could not schedule a delayed call leave"))
            .ok();
    }
    let content = serde_json::to_value(membership::left_membership()).ok()?;
    room.send_state_event_raw(
        &StateEventType::CallMember.to_string(),
        state_key(room, own).as_ref(),
        content,
    )
    .into_delayed(HANGUP_DELAY)
    .await
    .inspect_err(|error| {
        tracing::warn!(
            ?error,
            "delayed events unavailable, membership will expire instead of hanging up"
        );
    })
    .ok()
    .map(|response| response.delay_id)
}

async fn send_sticky_leave(room: &Room, own: &CallMember) -> Result<String, matrix_sdk::Error> {
    sticky::send_delayed_event(
        room,
        membership::MEMBER_EVENT_TYPE,
        sticky::LeaveOut::new(
            own.slot,
            own.member_id.clone(),
            sticky::LeaveCode::DelayedLeave,
        ),
        HANGUP_DELAY,
        sticky::STICKY_DURATION_MS,
    )
    .await
}

pub(crate) fn state_key(room: &Room, own: &CallMember) -> CallMemberStateKey {
    membership::membership_state_key(
        &own.user_id,
        own.own_device_id(),
        room.version()
            .as_ref()
            .map_or("", ruma::RoomVersionId::as_str),
    )
}

pub(crate) async fn protect_membership_renewal(
    client: &Client,
    delay: &Mutex<DelayState>,
) -> Postponed {
    let mut delay = delay.lock().await;
    let id = match &*delay {
        DelayState::Left => return Postponed::Gone,
        DelayState::Lost => return Postponed::Unreachable,
        DelayState::Unscheduled => return Postponed::Restarted,
        DelayState::Armed(id) => id.clone(),
    };
    let result = postpone(client, &id).await;
    if result == Postponed::Gone {
        *delay = DelayState::Lost;
    }
    result
}

pub(crate) async fn restore(room: &Room, own: &CallMember, delay: &Mutex<DelayState>) {
    let mut delay = delay.lock().await;
    if matches!(*delay, DelayState::Lost)
        && let Some(id) = schedule(room, own).await
    {
        *delay = DelayState::Armed(id);
    }
}

pub(crate) async fn refresh_encrypted(room: Room, own: CallMember, delay: Arc<Mutex<DelayState>>) {
    if !supported(&room.client()).await {
        return;
    }
    let mut delay = delay.lock().await;
    match &*delay {
        DelayState::Left => return,
        DelayState::Armed(id) => {
            if !cancel(&room.client(), id).await {
                return;
            }
        }
        DelayState::Unscheduled | DelayState::Lost => {}
    }
    *delay = DelayState::Lost;
    match send_sticky_leave(&room, &own).await {
        Ok(id) => *delay = DelayState::Armed(id),
        Err(error) => tracing::warn!(?error, "could not refresh the delayed call leave"),
    }
}

pub(crate) async fn postpone(client: &Client, delay_id: &str) -> Postponed {
    let gone = |error: &matrix_sdk::Error| {
        matches!(
            error.client_api_error_kind(),
            Some(ErrorKind::NotFound | ErrorKind::Forbidden)
        ) || error
            .as_client_api_error()
            .is_some_and(|error| error.status_code == http::StatusCode::CONFLICT)
    };
    let restart = || client.update_delayed_event(delay_id.to_owned(), UpdateAction::Restart, None);
    match restart
        .retry(HANGUP_RETRY)
        .when(|error| !gone(error))
        .sleep(matrix_sdk::sleep::sleep)
        .await
    {
        Ok(_) => Postponed::Restarted,
        Err(error) if gone(&error) => {
            tracing::warn!(?error, "the delayed hangup is gone");
            Postponed::Gone
        }
        Err(error) => {
            tracing::warn!(?error, "could not postpone the call hangup in time");
            Postponed::Unreachable
        }
    }
}

pub(crate) fn keep_postponing(client: Client, delay_id: String) -> Task {
    spawn(async move {
        loop {
            matrix_sdk::sleep::sleep(HANGUP_POSTPONE_INTERVAL).await;
            if postpone(&client, &delay_id).await != Postponed::Restarted {
                return;
            }
        }
    })
    .abort_on_drop()
}

pub(crate) fn keep_postponing_shared(
    client: Client,
    delay: Arc<Mutex<DelayState>>,
    wake: Arc<Notify>,
) -> Task {
    spawn(async move {
        loop {
            matrix_sdk::sleep::sleep(HANGUP_POSTPONE_INTERVAL).await;
            let id = match &*delay.lock().await {
                DelayState::Left => return,
                DelayState::Armed(id) => id.clone(),
                DelayState::Unscheduled | DelayState::Lost => continue,
            };
            if postpone(&client, &id).await == Postponed::Gone {
                let mut delay = delay.lock().await;
                if matches!(&*delay, DelayState::Armed(current) if *current == id) {
                    *delay = DelayState::Lost;
                    wake.notify_one();
                }
            }
        }
    })
    .abort_on_drop()
}

#[cfg(test)]
mod tests {
    use super::{HANGUP_DELAY, HANGUP_POSTPONE_INTERVAL, HANGUP_RETRY};

    #[test]
    fn postponing_gives_up_before_the_hangup_fires() {
        use backon::BackoffBuilder;

        let waits: Vec<_> = HANGUP_RETRY.build().map(|wait| wait.as_secs()).collect();
        assert_eq!(waits, [1, 2, 4]);
        let spent = std::time::Duration::from_secs(waits.iter().sum());
        assert!(HANGUP_POSTPONE_INTERVAL + spent < HANGUP_DELAY);
    }
}
