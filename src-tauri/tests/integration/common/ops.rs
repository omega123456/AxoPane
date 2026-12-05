use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axopane_lib::ops::{
    ConflictDecision, ConflictResolution, OpItem, OpKind, OpProgress, OpRuntime, OpState, OpStatus,
    OpsService, StartOpRequest, WorkerContext,
};
use axopane_lib::volumes::VolumeInfo;

pub type Clock = Arc<dyn Fn() -> Instant + Send + Sync>;

const VOLUME_BYTES: u64 = 1_000_000;

macro_rules! worker_harness {
    () => {
        pub struct WorkerHarness {
            pub shared_operation: ::std::sync::Arc<::std::sync::Mutex<OpState>>,
            pub resolver: ::std::sync::Arc<::std::sync::Condvar>,
            pub progress_log: ::std::sync::Arc<::std::sync::Mutex<Vec<OpProgress>>>,
            progress: Option<::std::sync::Arc<dyn Fn(OpProgress) + Send + Sync>>,
            instant_now: $crate::common::ops::Clock,
            start: ::std::time::Instant,
            rate_window: ::std::time::Duration,
        }

        impl WorkerHarness {
            pub fn new(state: OpState) -> Self {
                Self {
                    shared_operation: ::std::sync::Arc::new(::std::sync::Mutex::new(state)),
                    resolver: ::std::sync::Arc::default(),
                    progress_log: ::std::sync::Arc::default(),
                    progress: None,
                    instant_now: $crate::common::ops::real_clock(),
                    start: ::std::time::Instant::now(),
                    rate_window: $crate::common::ops::RATE_WINDOW,
                }
            }

            pub fn recording(state: OpState, instant_now: $crate::common::ops::Clock) -> Self {
                let harness = Self::new(state);
                let progress_log = ::std::sync::Arc::clone(&harness.progress_log);
                let emitter: ::std::sync::Arc<dyn Fn(OpProgress) + Send + Sync> =
                    ::std::sync::Arc::new(move |progress| {
                        progress_log
                            .lock()
                            .expect("progress log lock")
                            .push(progress);
                    });
                Self {
                    progress: Some(emitter),
                    instant_now,
                    start: ::std::time::Instant::now() - $crate::common::ops::RATE_WINDOW,
                    rate_window: ::std::time::Duration::ZERO,
                    ..harness
                }
            }

            pub fn context(&self) -> WorkerContext<'_> {
                WorkerContext {
                    shared_operation: &self.shared_operation,
                    resolver: &self.resolver,
                    progress: &self.progress,
                    start: self.start,
                    rate_window: self.rate_window,
                    instant_now: &self.instant_now,
                }
            }
        }
    };
}

pub(crate) use worker_harness;

worker_harness!();

impl WorkerHarness {
    pub fn first_item(&self) -> OpItem {
        self.shared_operation.lock().expect("operation lock").items[0].clone()
    }
}

pub const RATE_WINDOW: Duration = Duration::from_secs(1);

pub fn real_clock() -> Clock {
    Arc::new(Instant::now)
}

pub fn ever_advancing_clock(step: Duration) -> Clock {
    let now = Arc::new(Mutex::new(Instant::now()));
    Arc::new(move || {
        let mut guard = now.lock().expect("clock lock");
        *guard += step;
        *guard
    })
}

pub struct ControllableClock {
    pub now: Arc<Mutex<Instant>>,
    pub clock: Clock,
}

pub fn controllable_clock() -> ControllableClock {
    let now = Arc::new(Mutex::new(Instant::now()));
    let shared_now = Arc::clone(&now);
    let clock: Clock = Arc::new(move || *shared_now.lock().expect("clock lock"));
    ControllableClock { now, clock }
}

pub fn op_state(id: &str, kind: OpKind) -> OpState {
    OpState {
        id: id.to_string(),
        kind,
        destination_dir: PathBuf::new(),
        items: Vec::new(),
        volumes: HashSet::new(),
        status: OpStatus::Active,
        total_items: 0,
        total_bytes: 0,
        cancel: Arc::new(AtomicBool::new(false)),
        pause: Arc::new(AtomicBool::new(false)),
        skip: Arc::new(AtomicBool::new(false)),
        runtime: OpRuntime::default(),
    }
}

pub fn item(path: &str, name: &str) -> OpItem {
    OpItem {
        source_path: path.to_string(),
        name: name.to_string(),
        size_bytes: 10,
    }
}

pub fn item_at(path: &Path, size_bytes: u64) -> OpItem {
    OpItem {
        source_path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .expect("file name")
            .to_string_lossy()
            .into_owned(),
        size_bytes,
    }
}

pub fn op_item(path: &Path) -> OpItem {
    let metadata = std::fs::metadata(path).expect("metadata");
    item_at(path, metadata.len())
}

pub fn volume(mount_root: &str) -> VolumeInfo {
    VolumeInfo {
        mount_root: mount_root.to_string(),
        label: mount_root.to_string(),
        total_bytes: VOLUME_BYTES,
        free_bytes: VOLUME_BYTES,
        is_network: false,
        is_removable: false,
    }
}

pub fn decision(resolution: ConflictResolution) -> ConflictDecision {
    ConflictDecision {
        resolution,
        apply_to_all: false,
        rename_to: None,
    }
}

pub fn skip_decision() -> ConflictDecision {
    decision(ConflictResolution::Skip)
}

pub fn start_copy(service: &OpsService, destination_dir: &Path, items: Vec<OpItem>) -> String {
    service.start_op(StartOpRequest {
        kind: OpKind::Copy,
        destination_dir: destination_dir.to_string_lossy().into_owned(),
        items,
    })
}
