use std::sync::Arc;
use std::time::Duration;

use hashlink::LruCache;
use matrix_sdk::ruma::{OwnedUserId, UserId};
use parking_lot::Mutex;
use tokio::sync::oneshot;
use web_time::Instant;

use crate::SignedIn;
use crate::protocol::{ProfileView, RpcCode, RpcError};

const MAX_PROFILES: usize = 2000;
const MAX_LOOKUPS: usize = 24;
const FRESH: Duration = Duration::from_mins(30);
const FIRST_COOLDOWNS: [Duration; 3] = [
    Duration::from_secs(3),
    Duration::from_secs(10),
    Duration::from_secs(30),
];
const LONGEST_COOLDOWN: Duration = Duration::from_mins(1);
const RATE_LIMIT_PAUSE: Duration = Duration::from_secs(1);
const MAX_RATE_LIMIT_PAUSE: Duration = Duration::from_secs(30);

#[derive(smart_default::SmartDefault)]
pub(crate) struct ProfileCache {
    #[default(Mutex::new(LruCache::new(MAX_PROFILES)))]
    known: Mutex<LruCache<OwnedUserId, Known>>,
    turns: Arc<Mutex<Turns>>,
    resume_at: Mutex<Option<Instant>>,
}

#[derive(Default)]
struct Known {
    lookup: Arc<tokio::sync::Mutex<()>>,
    outcome: Option<(Instant, Result<ProfileView, RpcError>)>,
    failures: usize,
}

impl Known {
    fn answer(&self, max_age: Duration) -> Option<Result<ProfileView, RpcError>> {
        let (at, outcome) = self.outcome.as_ref()?;
        let lasts = match outcome {
            Ok(_) => max_age,
            Err(error) if matches!(error.code, RpcCode::NotFound) => FRESH,
            Err(_) => *FIRST_COOLDOWNS
                .get(self.failures)
                .unwrap_or(&LONGEST_COOLDOWN),
        };
        (at.elapsed() < lasts).then(|| outcome.clone())
    }
}

#[derive(Default)]
struct Turns {
    running: usize,
    waiting: Vec<oneshot::Sender<Turn>>,
}

struct Turn(Arc<Mutex<Turns>>);

impl Drop for Turn {
    fn drop(&mut self) {
        let next = {
            let mut turns = self.0.lock();
            turns.waiting.retain(|waiting| !waiting.is_closed());
            let next = turns.waiting.pop();
            if next.is_none() {
                turns.running -= 1;
            }
            next
        };
        if let Some(next) = next {
            let _ = next.send(Self(self.0.clone()));
        }
    }
}

impl ProfileCache {
    pub(crate) async fn get<F, Fut>(
        &self,
        user_id: &UserId,
        max_age: Option<Duration>,
        urgent: bool,
        fetch: F,
    ) -> Result<ProfileView, RpcError>
    where
        F: Fn() -> Fut,
        Fut: Future<Output = Result<ProfileView, RpcError>>,
    {
        let max_age = max_age.unwrap_or(FRESH);
        let (lookup, _running) = loop {
            let busy = {
                let mut known = self.known.lock();
                let entry = known
                    .entry(user_id.to_owned())
                    .or_insert_with(Known::default);
                if let Some(answer) = entry.answer(max_age)
                    && (answer.is_ok() || !urgent)
                {
                    return answer;
                }
                if urgent {
                    entry.lookup = Arc::default();
                }
                let lookup = entry.lookup.clone();
                match lookup.clone().try_lock_owned() {
                    Ok(running) => break (lookup, running),
                    Err(_) => lookup,
                }
            };
            drop(busy.lock().await);
        };

        let result = self.look_up(urgent, fetch).await;
        if !matches!(&result, Err(error) if matches!(error.code, RpcCode::RateLimited { .. }))
            && let Some(entry) = self.known.lock().get_mut(user_id)
            && Arc::ptr_eq(&entry.lookup, &lookup)
        {
            entry.failures = match (&result, &entry.outcome) {
                (Err(_), Some((_, Err(_)))) => entry.failures + 1,
                _ => 0,
            };
            entry.outcome = Some((Instant::now(), result.clone()));
        }
        result
    }

    pub(crate) fn forget(&self, user_id: &UserId) {
        self.known.lock().remove(user_id);
    }

    pub(crate) fn forget_failures(&self) {
        for (_, entry) in self.known.lock().iter_mut() {
            if matches!(&entry.outcome, Some((_, Err(error))) if !matches!(error.code, RpcCode::NotFound))
            {
                entry.outcome = None;
            }
        }
    }

    async fn look_up<F, Fut>(&self, urgent: bool, fetch: F) -> Result<ProfileView, RpcError>
    where
        F: Fn() -> Fut,
        Fut: Future<Output = Result<ProfileView, RpcError>>,
    {
        let _turn = if urgent { None } else { self.turn().await };
        if !urgent {
            self.wait_out_rate_limit().await;
        }
        let result = fetch().await;
        if !self.pause_if_rate_limited(&result) {
            return result;
        }
        self.wait_out_rate_limit().await;
        let result = fetch().await;
        self.pause_if_rate_limited(&result);
        result
    }

    async fn turn(&self) -> Option<Turn> {
        let turn = {
            let mut turns = self.turns.lock();
            if turns.running < MAX_LOOKUPS {
                turns.running += 1;
                return Some(Turn(self.turns.clone()));
            }
            let (sender, turn) = oneshot::channel();
            turns.waiting.push(sender);
            turn
        };
        turn.await.ok()
    }

    fn pause_if_rate_limited(&self, result: &Result<ProfileView, RpcError>) -> bool {
        let Err(RpcError {
            code: RpcCode::RateLimited { retry_after_ms },
            ..
        }) = result
        else {
            return false;
        };
        let pause = retry_after_ms
            .map_or(RATE_LIMIT_PAUSE, Duration::from_millis)
            .min(MAX_RATE_LIMIT_PAUSE);
        let mut resume_at = self.resume_at.lock();
        *resume_at = (*resume_at).max(Some(Instant::now() + pause));
        true
    }

    fn rate_limit_left(&self) -> Option<Duration> {
        (*self.resume_at.lock())?.checked_duration_since(Instant::now())
    }

    async fn wait_out_rate_limit(&self) {
        while let Some(left) = self.rate_limit_left() {
            matrix_sdk::sleep::sleep(left).await;
        }
    }
}

impl SignedIn {
    pub(crate) fn forget_own_profile(&self) {
        if let Some(user_id) = self.client().user_id() {
            self.state().profiles.forget(user_id);
        }
    }
}

#[cfg(test)]
#[path = "profile_cache_tests.rs"]
mod tests;
