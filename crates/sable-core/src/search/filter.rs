use matrix_search::IndexFilter;

use crate::protocol::{self, RpcCode, RpcError};

fn parsed_ids<T: TryFrom<String>>(ids: Vec<String>) -> Result<Vec<T>, RpcError> {
    ids.into_iter()
        .map(|id| T::try_from(id).map_err(|_| RpcCode::InvalidSearchFilter.into()))
        .collect()
}

pub(crate) fn index_filter(filter: protocol::SearchFilter) -> Result<IndexFilter, RpcError> {
    Ok(IndexFilter {
        rooms: parsed_ids(filter.rooms)?,
        senders: parsed_ids(filter.senders)?,
        mentions: parsed_ids(filter.mentions)?,
        has: filter.has,
        not_rooms: parsed_ids(filter.not_rooms)?,
        not_senders: parsed_ids(filter.not_senders)?,
        not_mentions: parsed_ids(filter.not_mentions)?,
        not_has: filter.not_has,
        after_ts: filter.after_ts,
        before_ts: filter.before_ts,
        phrases: filter.phrases,
        exclude: filter.exclude,
        pinned: filter.pinned,
        in_thread: filter.in_thread,
        file_types: filter.file_types,
        not_file_types: filter.not_file_types,
        pattern: filter.pattern,
        state_events: filter.state_events,
        words: Vec::new(),
    })
}
