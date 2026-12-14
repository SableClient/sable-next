use std::time::Duration;

use matrix_sdk::Room;
use matrix_sdk::deserialized_responses::TimelineEvent;
use matrix_sdk::ruma::EventId;
use matrix_sdk::ruma::events::relation::RelationType;

const LOOKUP_WAIT: Duration = Duration::from_secs(3);

pub(crate) async fn cached(room: &Room, event_id: &EventId) -> bool {
    let client = room.client();
    let Some(event_cache) = client.event_cache() else {
        return false;
    };
    let Ok((cache, _handles)) = event_cache.room(room.room_id()).await else {
        return false;
    };
    matches!(cache.find_event(event_id).await, Ok(Some(_)))
}

pub(crate) async fn event(room: &Room, event_id: &EventId) -> Option<TimelineEvent> {
    match matrix_sdk::timeout::timeout(
        Box::pin(room.load_or_fetch_event(event_id, None)),
        LOOKUP_WAIT,
    )
    .await
    {
        Ok(Ok(event)) => Some(event),
        Ok(Err(error)) => {
            tracing::warn!(%event_id, "event not loaded: {error}");
            None
        }
        Err(_) => {
            tracing::warn!(%event_id, "event did not load in time");
            None
        }
    }
}

pub(crate) async fn with_edits(
    room: &Room,
    event_id: &EventId,
) -> Option<(TimelineEvent, Vec<TimelineEvent>)> {
    let filter = Some(vec![RelationType::Replacement]);
    if let Some(event_cache) = room.client().event_cache()
        && let Ok((cache, _handles)) = event_cache.room(room.room_id()).await
        && let Ok(Some(found)) = cache
            .find_event_with_relations(event_id, filter.clone())
            .await
    {
        return Some(found);
    }
    match matrix_sdk::timeout::timeout(
        Box::pin(room.load_or_fetch_event_with_relations(event_id, filter, None)),
        LOOKUP_WAIT,
    )
    .await
    {
        Ok(Ok(found)) => Some(found),
        Ok(Err(error)) => {
            tracing::warn!(%event_id, "edits not loaded: {error}");
            None
        }
        Err(_) => {
            tracing::warn!(%event_id, "edits did not load in time");
            None
        }
    }
}
