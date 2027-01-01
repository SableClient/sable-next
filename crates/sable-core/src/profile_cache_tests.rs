use std::sync::atomic::{AtomicUsize, Ordering};

use matrix_sdk::ruma::api::client::profile::get_profile::v3::Response;
use matrix_sdk::ruma::owned_user_id;
use tokio::sync::{Semaphore, mpsc};

use super::*;
use crate::profiles::profile_view;

fn profile(user_id: &UserId) -> ProfileView {
    profile_view(user_id.to_owned(), &Response::default())
}

fn user(name: &str) -> OwnedUserId {
    UserId::parse(format!("@{name}:example.org")).unwrap()
}

struct Server {
    asked: mpsc::UnboundedSender<OwnedUserId>,
    answers: Semaphore,
}

fn server() -> (Arc<Server>, mpsc::UnboundedReceiver<OwnedUserId>) {
    let (asked, requests) = mpsc::unbounded_channel();
    let answers = Semaphore::new(0);
    (Arc::new(Server { asked, answers }), requests)
}

fn ask(
    cache: &Arc<ProfileCache>,
    server: &Arc<Server>,
    user_id: &UserId,
    urgent: bool,
) -> tokio::task::JoinHandle<Result<ProfileView, RpcError>> {
    let (cache, server, user_id) = (cache.clone(), server.clone(), user_id.to_owned());
    tokio::spawn(async move {
        cache
            .get(&user_id, None, urgent, || async {
                server.asked.send(user_id.clone()).unwrap();
                server.answers.acquire().await.unwrap().forget();
                Ok(profile(&user_id))
            })
            .await
    })
}

async fn settle() {
    for _ in 0..200 {
        tokio::task::yield_now().await;
    }
}

fn drain(requests: &mut mpsc::UnboundedReceiver<OwnedUserId>) -> Vec<OwnedUserId> {
    std::iter::from_fn(|| requests.try_recv().ok()).collect()
}

fn age(cache: &ProfileCache, user_id: &UserId, by: Duration) {
    let mut known = cache.known.lock();
    let (at, _) = known
        .get_mut(user_id)
        .and_then(|entry| entry.outcome.as_mut())
        .unwrap();
    *at -= by;
}

async fn failing(
    cache: &ProfileCache,
    user_id: &UserId,
    code: RpcCode,
    asked: &AtomicUsize,
) -> Result<ProfileView, RpcError> {
    cache
        .get(user_id, None, false, || async {
            asked.fetch_add(1, Ordering::Relaxed);
            Err(code.clone().into())
        })
        .await
}

#[tokio::test]
async fn callers_asking_at_once_share_one_lookup() {
    let cache = Arc::new(ProfileCache::default());
    let (server, mut requests) = server();
    let alice = user("alice");

    let lookups = [(); 3].map(|()| ask(&cache, &server, &alice, false));
    settle().await;
    server.answers.add_permits(1);
    for lookup in lookups {
        lookup.await.unwrap().unwrap();
    }
    ask(&cache, &server, &alice, false).await.unwrap().unwrap();

    assert_eq!(drain(&mut requests), [alice]);
}

#[tokio::test]
async fn a_caller_that_goes_away_leaves_the_lookup_to_the_next_one() {
    let cache = Arc::new(ProfileCache::default());
    let (server, mut requests) = server();
    let alice = user("alice");

    let first = ask(&cache, &server, &alice, false);
    settle().await;
    let second = ask(&cache, &server, &alice, false);
    settle().await;
    first.abort();
    server.answers.add_permits(1);

    second.await.unwrap().unwrap();
    assert_eq!(drain(&mut requests).len(), 2);
}

#[tokio::test]
async fn a_profile_older_than_the_caller_accepts_is_looked_up_again() {
    let cache = Arc::new(ProfileCache::default());
    let (server, mut requests) = server();
    let alice = user("alice");
    server.answers.add_permits(2);

    ask(&cache, &server, &alice, false).await.unwrap().unwrap();
    age(&cache, &alice, Duration::from_mins(29));
    ask(&cache, &server, &alice, false).await.unwrap().unwrap();
    assert_eq!(drain(&mut requests).len(), 1);

    age(&cache, &alice, Duration::from_mins(1));
    ask(&cache, &server, &alice, false).await.unwrap().unwrap();
    assert_eq!(drain(&mut requests).len(), 1);
}

#[tokio::test]
async fn a_lookup_running_when_the_profile_changes_is_not_kept() {
    let cache = Arc::new(ProfileCache::default());
    let (server, mut requests) = server();
    let alice = user("alice");

    let stale = ask(&cache, &server, &alice, false);
    settle().await;
    cache.forget(&alice);
    let fresh = ask(&cache, &server, &alice, false);
    settle().await;
    assert_eq!(drain(&mut requests).len(), 2);

    server.answers.add_permits(1);
    stale.await.unwrap().unwrap();
    assert!(cache.known.lock().get(&alice).unwrap().outcome.is_none());
    server.answers.add_permits(1);
    fresh.await.unwrap().unwrap();
    assert!(cache.known.lock().get(&alice).unwrap().outcome.is_some());
}

#[tokio::test]
async fn the_newest_lookup_waiting_runs_first_and_an_urgent_one_does_not_wait() {
    let cache = Arc::new(ProfileCache::default());
    let (server, mut requests) = server();
    for index in 0..MAX_LOOKUPS {
        ask(&cache, &server, &user(&format!("busy{index}")), false);
    }
    settle().await;
    assert_eq!(drain(&mut requests).len(), MAX_LOOKUPS);

    ask(&cache, &server, &user("older"), false);
    settle().await;
    let gone = ask(&cache, &server, &user("gone"), false);
    ask(&cache, &server, &user("newest"), false);
    settle().await;
    gone.abort();
    assert_eq!(drain(&mut requests).len(), 0);

    ask(&cache, &server, &user("opened"), true);
    settle().await;
    assert_eq!(drain(&mut requests), [user("opened")]);

    server.answers.add_permits(1);
    settle().await;
    assert_eq!(drain(&mut requests), [user("newest")]);
    server.answers.add_permits(MAX_LOOKUPS + 2);
    settle().await;
    assert_eq!(drain(&mut requests), [user("older")]);
    assert_eq!(cache.turns.lock().running, 0);
}

#[tokio::test]
async fn a_failed_lookup_cools_down_longer_each_time() {
    let cache = ProfileCache::default();
    let alice = user("alice");
    let asked = AtomicUsize::new(0);

    let cooldowns = FIRST_COOLDOWNS.into_iter().chain([LONGEST_COOLDOWN; 2]);
    for (index, cooldown) in cooldowns.enumerate() {
        for _ in 0..2 {
            failing(&cache, &alice, RpcCode::Unavailable, &asked)
                .await
                .unwrap_err();
        }
        assert_eq!(asked.load(Ordering::Relaxed), index + 1);
        age(&cache, &alice, cooldown);
    }
}

#[tokio::test]
async fn only_a_hidden_profile_stays_failed_when_the_network_is_back() {
    let cache = ProfileCache::default();
    let (alice, hidden) = (user("alice"), user("hidden"));
    let asked = AtomicUsize::new(0);
    for _ in 0..2 {
        failing(&cache, &alice, RpcCode::Unavailable, &asked)
            .await
            .unwrap_err();
        failing(&cache, &hidden, RpcCode::NotFound, &asked)
            .await
            .unwrap_err();
        age(&cache, &hidden, Duration::from_mins(5));
        cache.forget_failures();
    }

    assert_eq!(asked.load(Ordering::Relaxed), 3);
}

#[tokio::test]
async fn a_rate_limit_holds_every_lookup_and_the_refused_one_is_retried() {
    let cache = ProfileCache::default();
    let asked = AtomicUsize::new(0);
    let hint = Duration::from_millis(150);
    let started = Instant::now();
    let limited = || async {
        if asked.fetch_add(1, Ordering::Relaxed) == 0 {
            return Err(RpcCode::RateLimited {
                retry_after_ms: Some(150),
            }
            .into());
        }
        assert!(started.elapsed() >= hint);
        Ok(profile(&owned_user_id!("@alice:example.org")))
    };

    let (first, second) = (user("first"), user("second"));
    let (first, second) = tokio::join!(
        cache.get(&first, None, false, limited),
        cache.get(&second, None, false, limited)
    );

    first.unwrap();
    second.unwrap();
    assert_eq!(asked.load(Ordering::Relaxed), 3);
}
