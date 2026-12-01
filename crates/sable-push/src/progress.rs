//! Where each render spent its time, kept on disk so the next render can report one the
//! system killed, which leaves no other trace.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use tokio::time::Instant;

const DIR: &str = "push-progress";

/// iOS reuses the extension process, so a render's number counts the ones before it.
static RENDERS: AtomicU64 = AtomicU64::new(0);
static IN_FLIGHT: Mutex<Vec<Arc<Progress>>> = Mutex::new(Vec::new());

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Snapshot {
    pub(crate) stage: String,
    pub(crate) timings: String,
    pub(crate) render: u64,
}

pub(crate) struct Progress {
    render: u64,
    started: Instant,
    file: Option<PathBuf>,
    steps: Mutex<Vec<(&'static str, Instant)>>,
}

impl Progress {
    pub(crate) fn numbered(dir: Option<&Path>) -> Self {
        let render = RENDERS.fetch_add(1, Ordering::Relaxed) + 1;
        Self {
            render,
            started: Instant::now(),
            file: dir.map(|dir| dir.join(format!("{}-{render}.json", std::process::id()))),
            steps: Mutex::new(Vec::new()),
        }
    }

    pub(crate) fn start(root: &Path) -> Arc<Self> {
        let dir = root.join(DIR);
        let _ = std::fs::create_dir_all(&dir);
        let progress = Arc::new(Self::numbered(Some(&dir)));
        progress.save();
        IN_FLIGHT
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(Arc::clone(&progress));
        progress
    }

    pub(crate) fn set(&self, stage: &'static str) {
        self.steps
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push((stage, Instant::now()));
        self.save();
    }

    #[must_use]
    pub(crate) fn get(&self) -> &'static str {
        self.steps
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .last()
            .map_or("start", |(stage, _)| stage)
    }

    #[must_use]
    pub(crate) fn snapshot(&self) -> Snapshot {
        let now = Instant::now();
        let steps = self.steps.lock().unwrap_or_else(PoisonError::into_inner);
        let mut timings = Vec::with_capacity(steps.len() + 1);
        let mut previous = ("start", self.started);
        for &step in steps.iter().chain(std::iter::once(&("", now))) {
            let elapsed = step.1.saturating_duration_since(previous.1).as_millis();
            timings.push(format!("{} {elapsed}ms", previous.0));
            previous = step;
        }
        Snapshot {
            stage: steps.last().map_or("start", |(stage, _)| stage).to_owned(),
            timings: timings.join(", "),
            render: self.render,
        }
    }

    fn save(&self) {
        if let Some(file) = &self.file
            && let Ok(bytes) = serde_json::to_vec(&self.snapshot())
        {
            let _ = std::fs::write(file, bytes);
        }
    }

    pub(crate) fn finish(&self) {
        IN_FLIGHT
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|progress| !std::ptr::eq(progress.as_ref(), self));
        if let Some(file) = &self.file {
            let _ = std::fs::remove_file(file);
        }
    }
}

/// The render this process has been running longest, which is the one iOS expires first.
pub(crate) fn oldest_in_flight() -> Option<Arc<Progress>> {
    IN_FLIGHT
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .first()
        .cloned()
}

pub(crate) fn take_killed(root: &Path) -> Vec<Snapshot> {
    let own = format!("{}-", std::process::id());
    let Ok(entries) = std::fs::read_dir(root.join(DIR)) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with(&own))
        .filter_map(|entry| {
            let snapshot = std::fs::read(entry.path())
                .ok()
                .and_then(|bytes| serde_json::from_slice(&bytes).ok());
            let _ = std::fs::remove_file(entry.path());
            snapshot
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshots_time_each_stage_and_name_the_current_one() {
        let progress = Progress::numbered(None);
        assert_eq!(progress.get(), "start");
        progress.set("account");
        progress.set("fetch_event");
        let snapshot = progress.snapshot();
        assert_eq!(snapshot.stage, "fetch_event");
        let stages: Vec<_> = snapshot
            .timings
            .split(", ")
            .map(|timing| timing.split(' ').next().unwrap())
            .collect();
        assert_eq!(stages, ["start", "account", "fetch_event"]);
    }

    #[test]
    fn only_another_process_leaves_killed_renders() {
        let root = std::env::temp_dir().join(format!("sable-push-progress-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let progress = Progress::start(&root);
        progress.set("fetch_event");
        let other = root.join(DIR).join("1-1.json");
        std::fs::write(
            &other,
            serde_json::to_vec(&Snapshot {
                stage: "decrypt_event".to_owned(),
                timings: "start 1ms".to_owned(),
                render: 4,
            })
            .unwrap(),
        )
        .unwrap();
        let killed = take_killed(&root);
        assert_eq!(killed.len(), 1);
        assert_eq!(killed[0].stage, "decrypt_event");
        assert!(!other.exists());
        assert_eq!(take_killed(&root), Vec::new());
        progress.finish();
        assert!(std::fs::read_dir(root.join(DIR)).unwrap().next().is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
