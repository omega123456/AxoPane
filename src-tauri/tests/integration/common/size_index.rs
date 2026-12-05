use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime};

use axopane_lib::resource_coordinator::ResourceCoordinator;
use axopane_lib::search::SearchScope;
use axopane_lib::search::service::{RunTicket, SearchPage, SearchQueryRequest, SearchService};
use axopane_lib::size::fast_walk::{TestHooks, WalkOptions, subtree_total};
use axopane_lib::size::index::names::{OVERLAY_THRESHOLD_BYTES, OverlayThreshold};
use axopane_lib::size::index::persist::{self, ChangeFlags, SegmentRef, Snapshot};
use axopane_lib::size::index::platform::{FakePlatform, IndexPlatform, PowerSignal, RawEvent};
use axopane_lib::size::index::segment::SegmentPaths;
use axopane_lib::size::index::{
    IndexOptions, IndexRead, LaneSnapshot, SNAPSHOT_FILE, WalkBatching, names_path_beside,
};
use axopane_lib::size::{
    FolderSizeIndexStatus, IndexState, PaneSubscriptions, RequestMode, SizeRequest,
    SizeRequestWithVolumes, SizeService, SizeSource, SizeStateKind, SizeUpdate,
};
use tempfile::{TempDir, tempdir};

use crate::common::wait::{WAIT_TIMEOUT, notify_change, wait_until};

const GATE_POLL: Duration = Duration::from_millis(2);
const WALK_BUFFER_BYTES: usize = 4096;
const BOOST_TIMEOUT: Duration = Duration::from_secs(1);
const FIXED_NOW_SECS: u64 = 1_800_000_000;
const LIVE_EVENT_ID: u64 = 200;
const BARRIER_PANE: &str = "names-barrier";
const BARRIER_FOLDER: &str = "s";
const SMALL_OVERLAY_FOLDERS: usize = 8;

pub const MAC_ALWAYS_SKIPPED: [&str; 3] = ["/System/Volumes", "/Volumes", "/dev"];

pub const SMALL_OVERLAY: OverlayThreshold = OverlayThreshold {
    folders: SMALL_OVERLAY_FOLDERS,
    name_bytes: OVERLAY_THRESHOLD_BYTES,
};

pub const LOW_POWER: PowerSignal = PowerSignal::Conditions {
    low_power: true,
    thermal_pressure: false,
};

pub const THERMAL_PRESSURE: PowerSignal = PowerSignal::Conditions {
    low_power: false,
    thermal_pressure: true,
};

pub const NORMAL_POWER: PowerSignal = PowerSignal::Conditions {
    low_power: false,
    thermal_pressure: false,
};

#[derive(Default)]
pub struct Blocker {
    blocked: Mutex<HashSet<PathBuf>>,
    released: Condvar,
}

impl Blocker {
    pub fn block(&self, path: &Path) {
        self.blocked.lock().unwrap().insert(path.to_path_buf());
    }

    pub fn release(&self, path: &Path) {
        self.blocked.lock().unwrap().remove(path);
        self.released.notify_all();
    }

    fn wait(&self, path: &Path) {
        let mut blocked = self.blocked.lock().unwrap();
        while blocked.contains(path) {
            blocked = self.released.wait(blocked).unwrap();
        }
    }
}

#[derive(Default)]
pub struct CompactionGate {
    held: Mutex<bool>,
    changed: Condvar,
    started: AtomicUsize,
}

impl CompactionGate {
    pub fn hold(&self) {
        *self.held.lock().unwrap() = true;
    }

    pub fn release(&self) {
        *self.held.lock().unwrap() = false;
        self.changed.notify_all();
    }

    pub fn started(&self) -> usize {
        self.started.load(Ordering::SeqCst)
    }

    fn pass(&self, cancelled: &AtomicBool) {
        self.started.fetch_add(1, Ordering::SeqCst);
        notify_change();
        let mut held = self.held.lock().unwrap();
        while keeps_compaction_waiting(*held, cancelled) {
            held = self.changed.wait_timeout(held, GATE_POLL).unwrap().0;
        }
    }
}

fn keeps_compaction_waiting(held: bool, cancelled: &AtomicBool) -> bool {
    let is_cancelled = cancelled.load(Ordering::Relaxed);
    held && !is_cancelled
}

pub struct Subscription<'paths> {
    pub pane_id: &'paths str,
    pub current: Option<&'paths str>,
    pub folders: &'paths [&'paths str],
}

pub type Updates = Arc<Mutex<Vec<SizeUpdate>>>;

pub struct Harness {
    pub _dir: TempDir,
    pub root: PathBuf,
    pub roots: Vec<PathBuf>,
    pub excluded: Vec<PathBuf>,
    pub snapshot: PathBuf,
    pub platform: Arc<FakePlatform>,
    pub now: Arc<Mutex<SystemTime>>,
    pub live: Updates,
    pub statuses: Arc<Mutex<Vec<FolderSizeIndexStatus>>>,
    pub opened: Arc<Mutex<Vec<PathBuf>>>,
    pub blocker: Arc<Blocker>,
    pub parked: Arc<AtomicUsize>,
    pub protected: Vec<PathBuf>,
    pub user_exclusions: Vec<PathBuf>,
    pub home: Option<PathBuf>,
    pub collect_file_names: bool,
    pub batching: WalkBatching,
    pub overlay_threshold: OverlayThreshold,
    pub compactions: Arc<CompactionGate>,
    pub service: Option<SizeService>,
}

impl Default for Harness {
    fn default() -> Self {
        Self::new()
    }
}

impl Harness {
    pub fn new() -> Self {
        let temp_dir = tempdir().expect("temp dir");
        let base = temp_dir.path().canonicalize().expect("canonical temp dir");
        let root = base.join("idx");
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::create_dir_all(root.join("s")).unwrap();
        fs::create_dir_all(root.join("home/Documents/inner")).unwrap();
        fs::write(root.join("top.bin"), vec![0; 1]).unwrap();
        fs::write(root.join("a/a.bin"), vec![0; 10]).unwrap();
        fs::write(root.join("a/b/b.bin"), vec![0; 100]).unwrap();
        fs::write(root.join("s/s.bin"), vec![0; 5]).unwrap();
        fs::write(root.join("home/h.bin"), vec![0; 7]).unwrap();
        fs::write(root.join("home/Documents/secret.bin"), vec![0; 1000]).unwrap();
        Self {
            snapshot: base.join("cache").join(SNAPSHOT_FILE),
            protected: vec![root.join("home/Documents")],
            _dir: temp_dir,
            roots: vec![root.clone()],
            excluded: Vec::new(),
            root,
            platform: Arc::new(FakePlatform::default()),
            now: Arc::new(Mutex::new(
                SystemTime::UNIX_EPOCH + Duration::from_secs(FIXED_NOW_SECS),
            )),
            live: Arc::default(),
            statuses: Arc::default(),
            opened: Arc::default(),
            blocker: Arc::default(),
            parked: Arc::default(),
            user_exclusions: Vec::new(),
            home: None,
            collect_file_names: true,
            batching: WalkBatching::default(),
            overlay_threshold: OverlayThreshold::default(),
            compactions: Arc::default(),
            service: None,
        }
    }

    pub fn start(&mut self) -> &SizeService {
        let starts = self.platform.stream_starts().len();
        let options = self.index_options();
        self.service = Some(SizeService::with_folder_size_index_for_tests(
            BOOST_TIMEOUT,
            options,
        ));
        wait_until(WAIT_TIMEOUT, "stream start", || {
            self.platform.stream_starts().len() > starts
        });
        self.service()
    }

    fn index_options(&self) -> IndexOptions {
        let (opened, blocker) = (Arc::clone(&self.opened), Arc::clone(&self.blocker));
        let (now, parked) = (Arc::clone(&self.now), Arc::clone(&self.parked));
        let (live, statuses) = (Arc::clone(&self.live), Arc::clone(&self.statuses));
        let compactions = Arc::clone(&self.compactions);
        IndexOptions {
            collect_file_names: self.collect_file_names,
            roots: self.roots.clone(),
            excluded: self.excluded.clone(),
            protected: self.protected.clone(),
            stream_excluded: Vec::new(),
            user_exclusions: self.user_exclusions.clone(),
            home: self.home.clone(),
            snapshot_path: self.snapshot.clone(),
            batching: self.batching,
            overlay_threshold: self.overlay_threshold,
            platform: self.platform.clone(),
            clock: Arc::new(move || *now.lock().unwrap()),
            coordinator: Arc::new(ResourceCoordinator::new()),
            emit_sizes: Arc::new(move |updates| {
                live.lock().unwrap().extend(updates);
                notify_change();
            }),
            emit_status: Arc::new(move |status| {
                statuses.lock().unwrap().push(status);
                notify_change();
            }),
            walk_hooks: TestHooks {
                buffer_size: WALK_BUFFER_BYTES,
                before_dir_open: Some(Arc::new(move |dir: &Path| {
                    opened.lock().unwrap().push(dir.to_path_buf());
                    notify_change();
                    blocker.wait(dir);
                })),
                device_of: None,
            },
            on_background_parked: Arc::new(move || {
                parked.fetch_add(1, Ordering::SeqCst);
                notify_change();
            }),
            on_compaction_started: Arc::new(move |cancelled| compactions.pass(cancelled)),
        }
    }

    pub fn service(&self) -> &SizeService {
        self.service.as_ref().expect("started")
    }

    pub fn stop(&mut self) {
        self.service = None;
    }

    pub fn relaunch(&mut self) {
        self.stop();
        self.statuses.lock().unwrap().clear();
        self.forget_opened_folders();
        self.start();
    }

    pub fn path(&self, relative: &str) -> PathBuf {
        if relative.is_empty() {
            return self.root.clone();
        }
        self.root.join(relative)
    }

    pub fn key(&self, relative: &str) -> String {
        self.path(relative).to_string_lossy().into_owned()
    }

    pub fn cache_directory(&self) -> PathBuf {
        self.snapshot
            .parent()
            .expect("cache directory")
            .to_path_buf()
    }

    pub fn names_file(&self) -> PathBuf {
        names_path_beside(&self.snapshot)
    }

    pub fn state(&self) -> IndexState {
        self.service().folder_size_index_status().state
    }

    pub fn wait_state(&self, state: IndexState) {
        wait_until(WAIT_TIMEOUT, &format!("{state:?}"), || {
            self.state() == state
        });
    }

    pub fn lanes(&self) -> LaneSnapshot {
        self.service()
            .index_lanes_for_tests()
            .expect("index attached")
    }

    pub fn opened(&self, relative: &str) -> bool {
        self.opened.lock().unwrap().contains(&self.path(relative))
    }

    pub fn forget_opened_folders(&self) {
        self.opened.lock().unwrap().clear();
    }

    pub fn request(&self, relatives: &[&str], mode: RequestMode) -> Updates {
        let paths = relatives
            .iter()
            .map(|relative| self.key(relative))
            .collect();
        self.request_paths(paths, mode)
    }

    pub fn request_paths(&self, paths: Vec<String>, mode: RequestMode) -> Updates {
        let updates = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&updates);
        let request = SizeRequestWithVolumes {
            request: SizeRequest { paths, mode },
            volumes: Vec::new(),
        };
        self.service().request_paths_with_mode(
            request,
            Arc::new(move |batch| {
                sink.lock().unwrap().extend(batch);
                notify_change();
            }),
        );
        updates
    }

    pub fn answer_for(&self, relative: &str, mode: RequestMode) -> SizeUpdate {
        terminal(&self.request(&[relative], mode), &self.key(relative))
    }

    pub fn raw_event(&self, relative: &str, id: u64) -> RawEvent {
        RawEvent {
            path: self.path(relative),
            id,
            flags: ChangeFlags::default(),
            history_done: false,
        }
    }

    pub fn event(&self, relative: &str, flags: ChangeFlags) {
        let event = RawEvent {
            flags,
            ..self.raw_event(relative, LIVE_EVENT_ID)
        };
        assert!(self.platform.emit(vec![event]), "stream running");
    }

    pub fn history_done_event(&self, id: u64) -> RawEvent {
        RawEvent {
            history_done: true,
            ..self.raw_event("", id)
        }
    }

    pub fn finish_history_replay(&self, event_id: u64) {
        let history_done = self.history_done_event(event_id);
        assert!(self.platform.emit(vec![history_done]), "stream running");
    }

    pub fn finish_replay(&self) {
        self.finish_history_replay(self.platform.current_event_id());
    }

    pub fn signal_power(&self, signal: PowerSignal) -> bool {
        self.platform.signal(signal)
    }

    pub fn subscribe(&self, subscription: Subscription<'_>) {
        let folders = subscription
            .folders
            .iter()
            .map(|relative| self.key(relative))
            .collect();
        self.service().set_subscriptions(PaneSubscriptions {
            pane_id: subscription.pane_id.into(),
            current_path: subscription.current.map(|relative| self.key(relative)),
            folders,
        });
    }

    pub fn live_for(&self, relative: &str) -> Vec<SizeUpdate> {
        let key = self.key(relative);
        let live = self.live.lock().unwrap();
        live.iter()
            .filter(|update| update.path == key)
            .cloned()
            .collect()
    }

    pub fn has_live_update(&self, relative: &str) -> bool {
        !self.live_for(relative).is_empty()
    }

    pub fn has_live_size(&self, relative: &str, size_bytes: u64) -> bool {
        self.live_for(relative)
            .iter()
            .any(|update| update.size_bytes == Some(size_bytes))
    }
}

fn is_settled_update_for(update: &SizeUpdate, path: &str) -> bool {
    let is_for_path = update.path == path;
    is_for_path && update.state != SizeStateKind::Calculating
}

pub fn terminal(updates: &Updates, path: &str) -> SizeUpdate {
    let mut found = None;
    wait_until(WAIT_TIMEOUT, &format!("terminal update for {path}"), || {
        found = updates
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|update| is_settled_update_for(update, path))
            .cloned();
        found.is_some()
    });
    found.expect("terminal update")
}

pub fn fresh_total(path: &Path) -> u64 {
    subtree_total(
        path,
        &WalkOptions::new(Arc::new(AtomicBool::new(false)), None),
    )
    .expect("walk")
}

pub fn ready(index: &Harness, relative: &str) -> u64 {
    let update = index.answer_for(relative, RequestMode::Auto);
    assert_eq!(update.state, SizeStateKind::Ready, "{relative}: {update:?}");
    assert_eq!(update.source, SizeSource::Index);
    update.size_bytes.expect("bytes")
}

pub fn live_search(search: &SearchService, query: &str, scope: SearchScope) -> SearchPage {
    let run_ticket = RunTicket {
        ticket: search.begin(),
        cancelled: &|| false,
    };
    let request = SearchQueryRequest {
        query: query.into(),
        include_hidden: false,
        scope,
    };
    search.run(run_ticket, &request).expect("page")
}

pub fn read<R>(index: &Harness, read: impl FnOnce(IndexRead<'_>) -> R) -> R {
    index
        .service()
        .folder_size_index()
        .expect("index attached")
        .read_index(read)
        .expect("readable")
}

pub fn sorted_strings<'name>(names: impl Iterator<Item = &'name [u8]>) -> Vec<String> {
    let mut listed: Vec<String> = names
        .map(|name| String::from_utf8_lossy(name).into_owned())
        .collect();
    listed.sort();
    listed
}

pub fn indexed_names(index: &Harness, relative: &str) -> Option<Vec<String>> {
    let path = index.path(relative);
    read(index, |view| {
        let slot = view.tree.lookup(&path)?;
        let names = view.names.names_of(slot).expect("names readable")?;
        Some(sorted_strings(names.names()))
    })
}

pub fn owned(names: &[&str]) -> Option<Vec<String>> {
    Some(names.iter().map(|name| name.to_string()).collect())
}

pub fn files_on_disk(folder: &Path) -> Option<Vec<String>> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .expect("fixture folder")
        .map(|entry| entry.expect("entry"))
        .filter(|entry| entry.file_type().expect("type").is_file())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    Some(names)
}

pub fn barrier(index: &Harness) {
    let before = index.live_for(BARRIER_FOLDER).len();
    index.subscribe(Subscription {
        pane_id: BARRIER_PANE,
        current: None,
        folders: &[BARRIER_FOLDER],
    });
    wait_until(WAIT_TIMEOUT, "index thread barrier", || {
        index.live_for(BARRIER_FOLDER).len() > before
    });
    index.subscribe(Subscription {
        pane_id: BARRIER_PANE,
        current: None,
        folders: &[],
    });
}

pub fn blur(index: &Harness) {
    index.service().window_focus_changed(false);
    barrier(index);
}

pub fn saved(index: &Harness) -> Snapshot {
    persist::load(&index.snapshot).expect("saved manifest")
}

pub fn base_segment(index: &Harness) -> SegmentRef {
    let segments = saved(index).segments;
    assert_eq!(segments.len(), 1, "one base segment");
    segments[0]
}

pub fn paths_of(index: &Harness, segment: SegmentRef) -> SegmentPaths {
    SegmentPaths::numbered(&index.cache_directory(), segment.sequence)
}

fn is_saved(index: &Harness) -> bool {
    persist::load(&index.snapshot).is_some()
}

pub fn wait_for_the_base(index: &Harness) {
    wait_until(WAIT_TIMEOUT, "the base segment", || is_saved(index));
}

pub fn scan_and_save(index: &mut Harness) {
    index.start();
    index.wait_state(IndexState::UpToDate);
    wait_for_the_base(index);
}

fn entered_indexing(state: IndexState, previous_state: IndexState) -> bool {
    let is_indexing = state == IndexState::Indexing;
    let was_indexing = previous_state == IndexState::Indexing;
    is_indexing && !was_indexing
}

pub fn is_up_to_date_after_runs(index: &Harness, expected_runs: usize) -> bool {
    let has_expected_runs = indexing_runs(index) == expected_runs;
    has_expected_runs && index.state() == IndexState::UpToDate
}

pub fn is_up_to_date_after_a_run(index: &Harness) -> bool {
    let has_run = indexing_runs(index) > 0;
    has_run && index.state() == IndexState::UpToDate
}

pub fn indexing_runs(index: &Harness) -> usize {
    let statuses = index.statuses.lock().unwrap();
    let previous =
        std::iter::once(IndexState::NotReady).chain(statuses.iter().map(|status| status.state));
    statuses
        .iter()
        .zip(previous)
        .filter(|(status, before)| entered_indexing(status.state, *before))
        .count()
}

pub fn create_more_folders_than_a_small_overlay_holds(index: &mut Harness) -> Vec<PathBuf> {
    index.overlay_threshold = SMALL_OVERLAY;
    let many = index.path("many");
    let folders: Vec<PathBuf> = (0..=SMALL_OVERLAY.folders)
        .map(|number| many.join(format!("d{number}")))
        .collect();
    for folder in &folders {
        fs::create_dir_all(folder).unwrap();
    }
    folders
}
