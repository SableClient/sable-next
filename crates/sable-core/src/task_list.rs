use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use matrix_sdk::executor::spawn;
use tokio::sync::watch;

use crate::SignedIn;
use crate::protocol::{CoreEvent, RpcError, TaskKind, TaskView};
use crate::tasks::JoinHandleExt;

/// Work that finishes sooner is reported only where it started.
const SLOW_TASK: Duration = Duration::from_secs(3);

pub(crate) struct TaskList {
    next_id: AtomicU64,
    tasks: watch::Sender<Vec<TaskView>>,
}

impl Default for TaskList {
    fn default() -> Self {
        Self {
            next_id: AtomicU64::new(0),
            tasks: watch::Sender::new(Vec::new()),
        }
    }
}

impl TaskList {
    pub(crate) fn snapshot(&self) -> Vec<TaskView> {
        self.tasks.borrow().clone()
    }

    /// A failure stays listed until dismissed or until another task of its kind succeeds.
    pub(crate) async fn track<T>(
        &self,
        kind: TaskKind,
        work: impl Future<Output = Result<T, RpcError>>,
    ) -> Result<T, RpcError> {
        let mut work = std::pin::pin!(work);
        let result =
            if let Ok(result) = matrix_sdk::timeout::timeout(work.as_mut(), SLOW_TASK).await {
                result
            } else {
                let listed = Listed::new(self, kind.clone());
                let result = work.await;
                listed.settle(result.as_ref().err());
                result
            };
        if result.is_ok() {
            self.remove(|task| task.kind == kind && task.failure.is_some());
        }
        result
    }

    pub(crate) fn dismiss_failed(&self) {
        self.remove(|task| task.failure.is_some());
    }

    fn remove(&self, matches: impl Fn(&TaskView) -> bool) {
        self.tasks.send_if_modified(|tasks| {
            let before = tasks.len();
            tasks.retain(|task| !matches(task));
            tasks.len() != before
        });
    }
}

/// Unlists work dropped before it settles, so it cannot read as running forever.
struct Listed<'a> {
    list: &'a TaskList,
    id: u64,
    settled: bool,
}

impl<'a> Listed<'a> {
    fn new(list: &'a TaskList, kind: TaskKind) -> Self {
        let id = list.next_id.fetch_add(1, Ordering::Relaxed);
        list.tasks.send_modify(|tasks| {
            tasks.retain(|task| task.kind != kind || task.failure.is_none());
            tasks.push(TaskView {
                id,
                kind,
                failure: None,
            });
        });
        Self {
            list,
            id,
            settled: false,
        }
    }

    fn settle(mut self, error: Option<&RpcError>) {
        self.settled = true;
        let id = self.id;
        let Some(error) = error else {
            self.list.remove(|task| task.id == id);
            return;
        };
        self.list.tasks.send_if_modified(|tasks| {
            let Some(task) = tasks.iter_mut().find(|task| task.id == id) else {
                return false;
            };
            task.failure = Some(error.code.clone());
            true
        });
    }
}

impl Drop for Listed<'_> {
    fn drop(&mut self) {
        if !self.settled {
            let id = self.id;
            self.list.remove(|task| task.id == id);
        }
    }
}

impl SignedIn {
    pub(crate) fn task_list(&self) -> &TaskList {
        &self.state().task_list
    }

    pub(crate) fn watch_task_list(&self) {
        let mut changes = self.task_list().tasks.subscribe();
        let session = self.clone();
        self.track_session_task(
            spawn(async move {
                while changes.changed().await.is_ok() {
                    let tasks = changes.borrow_and_update().clone();
                    session.emit_if_current(CoreEvent::TasksChanged { tasks });
                }
            })
            .abort_on_drop(),
        );
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use serde_json::json;
    use tokio::sync::mpsc::UnboundedReceiver;
    use tokio::sync::oneshot;
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    use super::{SLOW_TASK, TaskList};
    use crate::api::SessionHandler;
    use crate::api::rooms::JoinParams;
    use crate::protocol::{CoreEvent, RpcCode, RpcError, TaskKind, TaskView};

    fn join(address: &str) -> TaskKind {
        TaskKind::Join {
            address: address.to_owned(),
        }
    }

    async fn settle_after(delay: Duration, result: Result<(), RpcError>) -> Result<(), RpcError> {
        tokio::time::sleep(delay).await;
        result
    }

    #[tokio::test(start_paused = true)]
    async fn work_that_finishes_quickly_is_never_listed() {
        let list = TaskList::default();
        let changes = list.tasks.subscribe();

        list.track(
            join("#a:example.org"),
            settle_after(Duration::from_secs(1), Ok(())),
        )
        .await
        .unwrap();

        assert!(!changes.has_changed().unwrap());
        assert!(list.snapshot().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn slow_work_is_listed_until_it_succeeds() {
        let list = TaskList::default();
        let (done, finished) = oneshot::channel::<()>();
        let work = async {
            finished.await.unwrap();
            Ok::<_, RpcError>(())
        };

        let tracked = list.track(join("#a:example.org"), work);
        let check = async {
            tokio::time::sleep(SLOW_TASK + Duration::from_millis(1)).await;
            assert_eq!(list.snapshot().len(), 1);
            assert!(list.snapshot()[0].failure.is_none());
            done.send(()).unwrap();
        };
        let (result, ()) = tokio::join!(tracked, check);

        result.unwrap();
        assert!(list.snapshot().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_failure_stays_until_dismissed() {
        let list = TaskList::default();

        list.track(
            join("#a:example.org"),
            settle_after(SLOW_TASK * 2, Err(RpcCode::Denied.into())),
        )
        .await
        .unwrap_err();

        let tasks = list.snapshot();
        assert_eq!(tasks.len(), 1);
        assert!(matches!(tasks[0].failure, Some(RpcCode::Denied)));

        list.dismiss_failed();
        assert!(list.snapshot().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_success_clears_the_failure_of_its_own_kind_only() {
        let list = TaskList::default();
        for address in ["#a:example.org", "#b:example.org"] {
            list.track(
                join(address),
                settle_after(SLOW_TASK * 2, Err(RpcCode::Denied.into())),
            )
            .await
            .unwrap_err();
        }

        list.track(join("#a:example.org"), settle_after(Duration::ZERO, Ok(())))
            .await
            .unwrap();

        let tasks = list.snapshot();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].kind, join("#b:example.org"));
    }

    async fn next_tasks(events: &mut UnboundedReceiver<CoreEvent>) -> Vec<TaskView> {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if let Some(CoreEvent::TasksChanged { tasks }) = events.recv().await {
                    return tasks;
                }
            }
        })
        .await
        .expect("tasks pushed")
    }

    #[tokio::test]
    async fn a_slow_join_is_pushed_with_its_failure() {
        let server = MatrixMockServer::new().await;
        let client = server.client_builder().build().await;
        Mock::given(method("POST"))
            .and(path_regex("^/_matrix/client/v3/join/"))
            .respond_with(
                ResponseTemplate::new(403)
                    .set_body_json(json!({"errcode": "M_FORBIDDEN", "error": "Not allowed"}))
                    .set_delay(SLOW_TASK + Duration::from_millis(200)),
            )
            .mount(server.server())
            .await;
        let (core, mut events) = crate::test_support::signed_in_core(&server, client).await;
        let session = core.signed_in().unwrap();
        session.watch_task_list();

        let joining = JoinParams {
            address: "!slow:example.org".to_owned(),
            via: Vec::new(),
        }
        .run(&session);
        let pushed = async {
            let listed = next_tasks(&mut events).await;
            let failed = next_tasks(&mut events).await;
            (listed, failed)
        };
        let (result, (listed, failed)) = tokio::join!(joining, pushed);

        result.unwrap_err();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].kind, join("!slow:example.org"));
        assert!(listed[0].failure.is_none());
        assert!(
            matches!(failed[0].failure, Some(RpcCode::Denied)),
            "{failed:?}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn dropped_work_is_unlisted() {
        let list = TaskList::default();
        let tracked = tokio::time::timeout(
            SLOW_TASK * 2,
            list.track(
                join("#a:example.org"),
                std::future::pending::<Result<(), RpcError>>(),
            ),
        );
        let check = async {
            tokio::time::sleep(SLOW_TASK + Duration::from_millis(1)).await;
            assert_eq!(list.snapshot().len(), 1);
        };
        let (result, ()) = tokio::join!(tracked, check);

        result.unwrap_err();
        assert!(list.snapshot().is_empty());
    }
}
