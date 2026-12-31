
use searchable::Query;
use serde::Serialize;

use super::SessionHandler;
use crate::search::MAX_SEARCH_RESULTS;
use crate::protocol::{SearchContextView, 
    RpcError, SearchCoverageView, SearchFilter, SearchHitView, SearchMetricsView,
};
use crate::SignedIn;

pub use crate::search::SearchOrder;



const MAX_SEARCH_CONTEXT: usize = 3;

domain! {
    messages,
    coverage,
    metrics,
    peer_start,
    peer_find,
    peer_reset,
}

#[sable_macros::wire(params)]
pub struct PeerStartParams {}

impl SessionHandler for PeerStartParams {
    type Ok = ();
    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.start_search_peers().await
    }
}

#[sable_macros::wire(params)]
pub struct PeerFindParams {}

impl SessionHandler for PeerFindParams {
    type Ok = ();
    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.find_search_peers().await
    }
}

#[sable_macros::wire(params)]
pub struct PeerResetParams {}

impl SessionHandler for PeerResetParams {
    type Ok = ();
    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.forget_search_sharing().await;
        Ok(())
    }
}

#[sable_macros::wire(params)]
pub struct MessagesParams {
    pub query: String,
    #[serde(default)]
    pub filter: SearchFilter,
    #[serde(default)]
    pub order: SearchOrder,
    pub limit: u32,
    pub offset: u32,
    #[serde(default)]
    pub context: u32,
    /// The query's words as the platform's word segmenter cut them, which is
    /// where Chinese and Japanese are split. Without them each unspaced run is
    /// one word.
    #[serde(default)]
    pub words: Vec<String>,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct MessagesOk {
    pub hits: Vec<SearchHitView>,
}

impl SessionHandler for MessagesParams {
    type Ok = MessagesOk;
    const ENDS_WITH_SESSION: bool = true;

    async fn run(self, session: &SignedIn) -> Result<MessagesOk, RpcError> {
        let Self {
            query,
            filter,
            order,
            limit,
            offset,
            context,
            words,
        } = self;
        let filter = crate::search::IndexFilter {
            words,
            ..crate::search::IndexFilter::try_from(filter)?
        };
        let limit = (limit as usize).min(MAX_SEARCH_RESULTS);
        let context = (context as usize).min(MAX_SEARCH_CONTEXT);
        let hits = session
            .search_messages(&query, &filter, order, limit, offset as usize, context)
            .await;

        let expand = crate::search::expands(order);
        let query = Query::new(&query, &filter.words);
        Ok(MessagesOk {
            hits: hits
                .into_iter()
                .map(|hit| {
                    let matched = query.matched_words(&hit.body, expand).into_iter().collect();
                    search_hit_view(hit, matched)
                })
                .collect(),
        })
    }
}

#[sable_macros::wire(params)]
pub struct CoverageParams {}

impl SessionHandler for CoverageParams {
    type Ok = SearchCoverageView;

    async fn run(self, session: &SignedIn) -> Result<SearchCoverageView, RpcError> {
        Ok(session.search_coverage().await)
    }
}

#[sable_macros::wire(params)]
pub struct MetricsParams {}

impl SessionHandler for MetricsParams {
    type Ok = SearchMetricsView;

    async fn run(self, session: &SignedIn) -> Result<SearchMetricsView, RpcError> {
        Ok(session.search_metrics().await)
    }
}

fn search_hit_view(hit: crate::search::Hit, matched: Vec<String>) -> SearchHitView {
    SearchHitView {
        room_id: hit.room_id,
        event_id: hit.event_id,
        body: hit.body,
        sender: hit.sender,
        origin_server_ts: hit.origin_server_ts,
        score: hit.score,
        matched,
        context_before: hit.before.into_iter().map(search_context_view).collect(),
        context_after: hit.after.into_iter().map(search_context_view).collect(),
    }
}

fn search_context_view(line: crate::search::ContextLine) -> SearchContextView {
    SearchContextView {
        event_id: line.event_id,
        body: line.body,
        sender: line.sender,
        origin_server_ts: line.origin_server_ts,
    }
}
