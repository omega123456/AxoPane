//! Folder-size index service: fake platform, temp roots, injected clock and
//! walk hooks. macOS only (the index is a macOS backend).

use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;

use axopane_lib::search::service::{SearchBackend, SearchBackendKind, SearchService};
use axopane_lib::search::source::FolderTreeSource;
use axopane_lib::search::{SearchError, SearchScope};
use axopane_lib::size::index::persist::{self, ChangeFlags};
use axopane_lib::size::index::platform::{
    DATA_VOLUME_PREFIX, PowerSignal, RawEvent, normalize, protected_roots, stream_exclusions,
};
use axopane_lib::size::index::{LaneSnapshot, TreeUnavailable};
use axopane_lib::size::{
    IndexBackend, IndexState, NaReason, PaneSubscriptions, PauseReason, RequestMode, SizeBackend,
    SizeSource, SizeStateKind, SizeUpdate,
};

use crate::common::size_index::{
    Harness, LOW_POWER, NORMAL_POWER, Subscription, THERMAL_PRESSURE, fresh_total, indexing_runs,
    live_search, ready, terminal,
};
use crate::common::wait::{WAIT_TIMEOUT, wait_until};
use crate::common::{LEFT_PANE, RIGHT_PANE};

const DAYS_PAST_WEEKLY_VERIFICATION: u64 = 8;
const SECONDS_PER_DAY: u64 = 24 * 60 * 60;
const PAST_WEEKLY_VERIFICATION_INTERVAL: Duration =
    Duration::from_secs(DAYS_PAST_WEEKLY_VERIFICATION * SECONDS_PER_DAY);
const TEST_HOME: &str = "/Users/me";
const MAX_FSEVENTS_EXCLUSIONS: usize = 8;

fn is_exact_size(update: &SizeUpdate, size_bytes: u64) -> bool {
    let has_size = update.size_bytes == Some(size_bytes);
    has_size && !update.is_lower_bound
}

#[test]
fn cold_scan_reports_progress_states_and_saves_the_pre_scan_event_id() {
    let mut index = Harness::new();
    index.platform.set_event_id(500);
    index.blocker.block(&index.path(""));
    index.start();
    wait_until(WAIT_TIMEOUT, "cold scan", || index.opened(""));
    // Events after the capture must not move the saved ID.
    index.platform.set_event_id(900);
    index.blocker.release(&index.path(""));
    index.wait_state(IndexState::UpToDate);

    let states: Vec<IndexState> = index
        .statuses
        .lock()
        .unwrap()
        .iter()
        .map(|status| status.state)
        .collect();
    assert_eq!(states.first(), Some(&IndexState::NotReady));
    let indexing = states
        .iter()
        .position(|status| *status == IndexState::Indexing)
        .expect("indexing");
    assert_eq!(states.last(), Some(&IndexState::UpToDate));
    assert!(indexing > 0);
    let status = index.service().folder_size_index_status();
    assert_eq!(status.backend, IndexBackend::MacIndex);
    assert!(status.is_available);
    assert_eq!(index.platform.stream_starts(), vec![None]);

    wait_until(WAIT_TIMEOUT, "snapshot", || {
        persist::load(&index.snapshot).is_some()
    });
    let saved = persist::load(&index.snapshot).expect("snapshot");
    assert_eq!(saved.meta.event_id, 500);
    assert_eq!(saved.meta.volume_uuid, "FAKE-VOLUME");
    assert_eq!(saved.meta.os_build, "FAKE-BUILD");
    assert!(saved.meta.last_full_scan_secs > 0);

    // The protected folder was never read; totals match a fresh walk without it.
    assert!(!index.opened("home/Documents"));
    let without = fresh_total(&index.root) - 1000;
    assert_eq!(ready(&index, ""), without);
    assert_eq!(ready(&index, "a"), fresh_total(&index.path("a")));
}

#[test]
fn indexed_requests_answer_without_walking_and_auto_skips_outside_paths() {
    let index = up_to_date_index();
    index.forget_opened_folders();

    assert_eq!(ready(&index, "a/b"), 100);
    assert!(
        index.opened.lock().unwrap().is_empty(),
        "served from the index"
    );
    assert_eq!(
        index
            .service()
            .choose_backend_for_path(&index.path("a"), &[]),
        SizeBackend::Index
    );

    let outside = index.root.parent().unwrap().join("cache");
    fs::create_dir_all(&outside).unwrap();
    let key = outside.to_string_lossy().into_owned();
    let auto = terminal(
        &index.request_paths(vec![key.clone()], RequestMode::Auto),
        &key,
    );
    assert_eq!(auto.state, SizeStateKind::Unknown);
    assert!(!index.opened.lock().unwrap().contains(&outside));
    let manual = terminal(
        &index.request_paths(vec![key.clone()], RequestMode::Manual),
        &key,
    );
    assert_eq!(manual.state, SizeStateKind::Ready);
    assert_eq!(manual.source, SizeSource::Manual);
}

#[test]
fn a_boost_is_served_while_background_work_is_stuck() {
    let mut index = Harness::new();
    index.blocker.block(&index.path(""));
    index.start();
    wait_until(WAIT_TIMEOUT, "cold scan", || index.opened(""));

    let key = index.key("a");
    let updates = index.request(&["a"], RequestMode::Auto);
    let first = updates.lock().unwrap().first().cloned().expect("immediate");
    assert_eq!(first.state, SizeStateKind::Calculating);
    let answer = terminal(&updates, &key);
    assert_eq!(answer.size_bytes, Some(110));
    assert_eq!(
        index.state(),
        IndexState::Indexing,
        "background still blocked"
    );

    index.blocker.release(&index.path(""));
    index.wait_state(IndexState::UpToDate);
    assert_eq!(ready(&index, ""), fresh_total(&index.root) - 1000);
}

#[test]
fn one_boost_runs_at_a_time_newest_first() {
    let index = up_to_date_index();
    index.forget_opened_folders();

    index.blocker.block(&index.path("a"));
    let first = index.request(&["a"], RequestMode::Refresh);
    wait_until(WAIT_TIMEOUT, "first boost", || index.opened("a"));
    let second = index.request(&["s"], RequestMode::Refresh);
    let third = index.request(&["home"], RequestMode::Refresh);
    let lanes = index.lanes();
    assert_eq!(lanes.boost_running, Some(index.key("a")));
    assert_eq!(
        lanes.boosts_queued,
        vec![index.key("home"), index.key("s")],
        "queued behind, newest first"
    );
    assert!(!index.opened("s"));
    assert!(!index.opened("home"));
    assert_eq!(
        index.service().cancel_many(&[index.key("s")]),
        1,
        "a queued boost can be cancelled"
    );
    let fourth = index.request(&["s"], RequestMode::Refresh);

    index.blocker.release(&index.path("a"));
    assert_eq!(terminal(&first, &index.key("a")).size_bytes, Some(110));
    assert_eq!(terminal(&fourth, &index.key("s")).size_bytes, Some(5));
    assert_eq!(terminal(&third, &index.key("home")).size_bytes, Some(7));
    assert!(
        second
            .lock()
            .unwrap()
            .iter()
            .all(|update| update.state == SizeStateKind::Calculating)
    );
    let opened = index.opened.lock().unwrap().clone();
    let at = |path: PathBuf| {
        opened
            .iter()
            .position(|opened_path| *opened_path == path)
            .expect("opened")
    };
    assert!(
        at(index.path("s")) < at(index.path("home")),
        "newest first: {opened:?}"
    );
}

#[test]
fn a_boost_skips_indexed_subtrees_and_ignores_the_power_gate() {
    let index = up_to_date_index();

    // Low Power Mode holds background work; a new folder stays pending.
    assert!(index.signal_power(LOW_POWER));
    fs::create_dir(index.path("a/new")).unwrap();
    fs::write(index.path("a/new/n.bin"), vec![0; 3]).unwrap();
    index.forget_opened_folders();
    index.event("a", ChangeFlags::default());
    wait_until(WAIT_TIMEOUT, "re-read", || index.opened("a"));
    wait_until(WAIT_TIMEOUT, "paused", || {
        index.state() == IndexState::Paused
    });

    let answer = index.answer_for("a", RequestMode::Auto);
    assert_eq!(answer.size_bytes, Some(113));
    assert!(index.opened("a/new"));
    assert!(!index.opened("a/b"), "indexed subtree skipped");
}

#[test]
fn background_work_pauses_for_power_and_resumes() {
    let mut index = Harness::new();
    index.platform.set_initial_conditions(true, false);
    index.start();
    wait_until(WAIT_TIMEOUT, "paused", || {
        index.state() == IndexState::Paused
    });
    let status = index.service().folder_size_index_status();
    assert_eq!(status.pause_reason, Some(PauseReason::LowPowerMode));
    let held = LaneSnapshot {
        background_queued: 1,
        background_running: false,
        boosts_queued: Vec::new(),
        boost_running: None,
        power_paused: true,
    };
    assert_eq!(index.lanes(), held, "the cold scan waits at the gate");
    assert!(index.opened.lock().unwrap().is_empty(), "nothing walked");

    index.signal_power(THERMAL_PRESSURE);
    wait_until(WAIT_TIMEOUT, "thermal", || {
        index.service().folder_size_index_status().pause_reason == Some(PauseReason::Thermal)
    });
    index.signal_power(PowerSignal::WillSleep);
    index.signal_power(NORMAL_POWER);
    wait_until(WAIT_TIMEOUT, "asleep", || {
        index.state() == IndexState::Indexing
    });
    assert_eq!(index.lanes(), held, "sleep still holds the gate");
    assert!(index.opened.lock().unwrap().is_empty(), "asleep");

    index.signal_power(PowerSignal::DidWake);
    index.wait_state(IndexState::UpToDate);
}

#[test]
fn a_running_background_walk_stops_at_the_next_folder_while_paused() {
    let mut index = Harness::new();
    index.blocker.block(&index.path("a"));
    index.start();
    wait_until(WAIT_TIMEOUT, "walk reaches a", || index.opened("a"));
    index.signal_power(LOW_POWER);
    wait_until(WAIT_TIMEOUT, "paused", || {
        index.state() == IndexState::Paused
    });
    let before = index.opened.lock().unwrap().len();
    index.blocker.release(&index.path("a"));
    wait_until(WAIT_TIMEOUT, "walk parked", || {
        index.parked.load(Ordering::SeqCst) > 0
    });
    assert!(index.lanes().background_running);
    assert_eq!(
        index.opened.lock().unwrap().len(),
        before,
        "no further folders"
    );

    index.signal_power(NORMAL_POWER);
    index.wait_state(IndexState::UpToDate);
    assert!(index.opened("a/b"));
}

fn subscribe_left_pane_to(index: &Harness, folders: &[&str]) {
    index.subscribe(Subscription {
        pane_id: LEFT_PANE,
        current: Some(""),
        folders,
    });
}

#[test]
fn subscribed_folders_get_live_updates_and_others_do_not() {
    let index = up_to_date_index();

    subscribe_left_pane_to(&index, &["a"]);
    wait_until(WAIT_TIMEOUT, "current totals on subscribe", || {
        !index.live_for("a").is_empty()
    });
    assert_eq!(index.live_for("a")[0].size_bytes, Some(110));

    fs::write(index.path("a/more.bin"), vec![0; 40]).unwrap();
    fs::write(index.path("s/more.bin"), vec![0; 40]).unwrap();
    index.event("a", ChangeFlags::default());
    index.event("s", ChangeFlags::default());
    wait_until(WAIT_TIMEOUT, "live update", || {
        index.live_for("a").len() == 2
    });
    assert_eq!(index.live_for("a")[1].size_bytes, Some(150));
    assert!(index.live_for("s").is_empty(), "not subscribed");
}

#[test]
fn replacing_the_subscription_set_drops_the_old_paths() {
    let index = up_to_date_index();
    subscribe_left_pane_to(&index, &["a"]);
    wait_until(WAIT_TIMEOUT, "a subscribed", || {
        index.live_for("a").len() == 1
    });

    subscribe_left_pane_to(&index, &["s"]);
    wait_until(WAIT_TIMEOUT, "s subscribed", || {
        index.live_for("s").len() == 1
    });
    fs::write(index.path("a/again.bin"), vec![0; 1]).unwrap();
    index.event("a", ChangeFlags::default());
    fs::write(index.path("s/again.bin"), vec![0; 1]).unwrap();
    index.event("s", ChangeFlags::default());
    wait_until(WAIT_TIMEOUT, "s update", || index.live_for("s").len() == 2);
    assert_eq!(index.live_for("a").len(), 1, "a no longer subscribed");
}

#[test]
fn clearing_the_subscription_set_stops_updates() {
    let index = up_to_date_index();
    subscribe_left_pane_to(&index, &["s"]);
    wait_until(WAIT_TIMEOUT, "s subscribed", || {
        index.live_for("s").len() == 1
    });

    // Clearing the set (Trash, tab close) stops updates.
    index.subscribe(Subscription {
        pane_id: LEFT_PANE,
        current: None,
        folders: &[],
    });
    fs::write(index.path("s/third.bin"), vec![0; 1]).unwrap();
    index.event("s", ChangeFlags::default());
    index.subscribe(Subscription {
        pane_id: RIGHT_PANE,
        current: None,
        folders: &["a"],
    });
    wait_until(WAIT_TIMEOUT, "right pane", || {
        index.live_for("a").len() == 1
    });
    assert_eq!(index.live_for("s").len(), 1);
}

fn up_to_date_index() -> Harness {
    let mut index = Harness::new();
    index.start();
    index.wait_state(IndexState::UpToDate);
    index
}

#[test]
fn a_new_subscribed_folder_is_sized_from_a_data_volume_prefixed_event() {
    let index = up_to_date_index();
    index.subscribe(Subscription {
        pane_id: LEFT_PANE,
        current: None,
        folders: &["a/new"],
    });

    fs::create_dir(index.path("a/new")).unwrap();
    fs::write(index.path("a/new/n.bin"), vec![0; 3]).unwrap();
    let prefixed = PathBuf::from(format!("{DATA_VOLUME_PREFIX}{}", index.key("a")));
    assert_eq!(normalize(&prefixed), index.path("a"));
    index.platform.emit(vec![RawEvent {
        path: prefixed,
        ..index.raw_event("a", 300)
    }]);
    wait_until(WAIT_TIMEOUT, "new folder sized", || {
        !index.live_for("a/new").is_empty()
    });
    assert_eq!(ready(&index, "a"), 113);
}

#[test]
fn a_removed_folder_is_pruned_and_subtracted() {
    let index = up_to_date_index();

    fs::remove_dir_all(index.path("a/b")).unwrap();
    index.event("a/b", ChangeFlags::default());
    index.event("a", ChangeFlags::default());
    // Re-reads run on the index thread in order; a flush is a barrier.
    index.service().flush_index();
    assert_eq!(ready(&index, "a"), 10, "pruned");
}

#[test]
fn must_scan_sub_dirs_rescans_only_that_subtree() {
    let index = up_to_date_index();
    index.subscribe(Subscription {
        pane_id: LEFT_PANE,
        current: None,
        folders: &["s"],
    });

    fs::write(index.path("s/deep.bin"), vec![0; 20]).unwrap();
    index.event(
        "s",
        ChangeFlags {
            must_scan_sub_dirs: true,
            ..ChangeFlags::default()
        },
    );
    wait_until(WAIT_TIMEOUT, "rescan", || {
        index
            .live_for("s")
            .iter()
            .any(|update| update.size_bytes == Some(25))
    });
    index.wait_state(IndexState::UpToDate);
}

#[test]
fn dropped_events_force_a_full_rescan() {
    let index = up_to_date_index();
    let runs_before_drop = indexing_runs(&index);

    index.event(
        "",
        ChangeFlags {
            kernel_dropped: true,
            ..ChangeFlags::default()
        },
    );
    wait_until(WAIT_TIMEOUT, "full rescan", || {
        indexing_runs(&index) > runs_before_drop
    });
    index.wait_state(IndexState::UpToDate);
}

#[test]
fn unvisited_protected_folders_are_unknown_until_visited() {
    let mut index = up_to_date_index();

    let home = index.answer_for("home", RequestMode::Auto);
    assert_eq!(home.size_bytes, Some(7));
    assert!(home.is_lower_bound);
    assert_eq!(home.skipped_roots, Some(vec!["Documents".to_string()]));
    assert_eq!(home.skipped_more, None);

    for mode in [RequestMode::Auto, RequestMode::Manual] {
        let docs = index.request(&["home/Documents", "home/Documents/inner"], mode);
        assert_eq!(
            terminal(&docs, &index.key("home/Documents")).state,
            SizeStateKind::Unknown
        );
        assert_eq!(
            terminal(&docs, &index.key("home/Documents/inner")).state,
            SizeStateKind::Unknown
        );
    }
    index.event("home/Documents", ChangeFlags::default());
    index.service().flush_index();
    assert!(!index.opened("home/Documents"), "never read");

    // Visiting it (a pane's current path) marks it visited and scans it.
    index.subscribe(Subscription {
        pane_id: LEFT_PANE,
        current: Some("home/Documents/inner"),
        folders: &["home"],
    });
    let docs = index.answer_for("home/Documents", RequestMode::Auto);
    assert_eq!(docs.size_bytes, Some(1000));
    wait_until(WAIT_TIMEOUT, "home resolves", || {
        index
            .live_for("home")
            .iter()
            .any(|update| is_exact_size(update, 1007))
    });
    index.service().flush_index();
    let saved = persist::load(&index.snapshot).expect("snapshot");
    assert_eq!(saved.meta.visited_roots, vec![index.path("home/Documents")]);

    // The visit survives a relaunch.
    index.relaunch();
    let docs = index.answer_for("home/Documents", RequestMode::Auto);
    assert_eq!(docs.size_bytes, Some(1000), "{docs:?}");
}

#[test]
fn full_disk_access_lifts_the_skip_list() {
    let mut index = up_to_date_index();
    assert!(!index.opened("home/Documents"));

    index.platform.set_full_disk_access(true);
    index.service().window_focus_changed(true);
    wait_until(WAIT_TIMEOUT, "documents scanned", || {
        index.opened("home/Documents")
    });
    index.wait_state(IndexState::UpToDate);
    let home = index.answer_for("home", RequestMode::Auto);
    assert_eq!(home.size_bytes, Some(1007));
    assert!(!home.is_lower_bound);

    // A later launch without access drops the stale data again.
    index.stop();
    index.platform.set_full_disk_access(false);
    index.start();
    let home = index.answer_for("home", RequestMode::Auto);
    assert_eq!(home.size_bytes, Some(7));
    assert!(home.is_lower_bound);
}

#[test]
fn denied_folders_are_na_and_make_ancestors_lower_bounds() {
    let mut index = Harness::new();
    let locked = index.path("s/locked");
    fs::create_dir(&locked).unwrap();
    fs::write(locked.join("x.bin"), vec![0; 9]).unwrap();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
    index.start();
    index.wait_state(IndexState::UpToDate);

    let denied = index.answer_for("s/locked", RequestMode::Auto);
    assert_eq!(denied.state, SizeStateKind::Na);
    assert_eq!(denied.na_reason, Some(NaReason::Denied));
    let parent = index.answer_for("s", RequestMode::Auto);
    assert_eq!(parent.size_bytes, Some(5));
    assert!(parent.is_lower_bound);
    assert_eq!(parent.skipped_roots, None);
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn progress_is_throttled_by_the_injected_clock() {
    let mut index = Harness::new();
    let second = index.root.parent().unwrap().join("second");
    fs::create_dir_all(second.join("d")).unwrap();
    fs::write(second.join("d/f.bin"), vec![0; 4]).unwrap();
    index.roots.push(second.clone());
    index.collect_file_names = false;
    index.blocker.block(&second);
    index.start();
    let scanned = |index: &Harness| -> Vec<u64> {
        index
            .statuses
            .lock()
            .unwrap()
            .iter()
            .filter_map(|status| status.items_scanned)
            .collect()
    };

    // The first root's records land while the clock stands still: no tick.
    wait_until(WAIT_TIMEOUT, "second root", || {
        index.opened.lock().unwrap().contains(&second)
    });
    index.service().flush_index();
    let throttled = scanned(&index);

    // A second later, the next records report progress: folders plus files
    // (idx: 5 folders, 5 files; second: 2 folders, 1 file).
    *index.now.lock().unwrap() += Duration::from_secs(1);
    index.blocker.release(&second);
    assert_eq!(throttled, vec![0], "only the transition");
    index.wait_state(IndexState::UpToDate);
    assert_eq!(scanned(&index), vec![0, 13]);
}

#[test]
fn relaunch_replays_history_and_weekly_verification_rescans() {
    let mut index = Harness::new();
    index.platform.set_event_id(500);
    index.start();
    index.wait_state(IndexState::UpToDate);
    index.stop();

    // While closed: a file appears; the device moved on to ID 700.
    fs::write(index.path("a/b/offline.bin"), vec![0; 1000]).unwrap();
    index.platform.set_event_id(700);
    index.relaunch();
    wait_until(WAIT_TIMEOUT, "catch-up", || {
        index.state() == IndexState::Updating
    });
    assert_eq!(ready(&index, "a/b"), 100, "old totals served at once");
    assert_eq!(index.platform.stream_starts().last(), Some(&Some(500)));
    index.platform.emit(vec![
        index.raw_event("a/b", 650),
        index.history_done_event(700),
    ]);
    index.wait_state(IndexState::UpToDate);
    assert_eq!(ready(&index, "a/b"), 1100);
    assert_eq!(
        index.opened.lock().unwrap().clone(),
        vec![index.path("a/b")],
        "no rescan"
    );
    let saved = persist::load(&index.snapshot).expect("snapshot");
    assert_eq!(saved.meta.event_id, 700);

    // Eight days later, focus triggers the weekly full rescan.
    *index.now.lock().unwrap() += PAST_WEEKLY_VERIFICATION_INTERVAL;
    index.service().window_focus_changed(true);
    wait_until(WAIT_TIMEOUT, "weekly rescan", || index.opened(""));
    index.wait_state(IndexState::UpToDate);
}

#[test]
fn replay_fallbacks_force_a_full_rescan() {
    let mut index = Harness::new();
    index.platform.set_event_id(500);
    index.start();
    index.wait_state(IndexState::UpToDate);
    index.stop();

    // Coalesced history during replay.
    index.platform.set_event_id(600);
    index.forget_opened_folders();
    index.start();
    let coalesced = RawEvent {
        flags: ChangeFlags {
            must_scan_sub_dirs: true,
            ..ChangeFlags::default()
        },
        ..index.raw_event("a", 550)
    };
    index
        .platform
        .emit(vec![coalesced, index.history_done_event(600)]);
    wait_until(WAIT_TIMEOUT, "rescan", || index.opened(""));
    index.wait_state(IndexState::UpToDate);
    index.stop();

    // A macOS update (another build) rescans and stores the new build.
    index.platform.set_os_build(Some("NEXT-BUILD"));
    index.start();
    index.wait_state(IndexState::UpToDate);
    assert_eq!(index.platform.stream_starts().last(), Some(&None));
    index.service().flush_index();
    let saved = persist::load(&index.snapshot).expect("snapshot");
    assert_eq!(saved.meta.os_build, "NEXT-BUILD");
    index.stop();

    // Another volume, then an event ID behind the saved one.
    index.platform.set_volume_uuid(Some("OTHER"));
    index.start();
    index.wait_state(IndexState::UpToDate);
    assert_eq!(index.platform.stream_starts().last(), Some(&None));
    index.stop();
    index.platform.set_event_id(10);
    index.start();
    index.wait_state(IndexState::UpToDate);
    assert_eq!(index.platform.stream_starts().last(), Some(&None));
    index.stop();

    // A corrupt snapshot is a fresh start, never a crash.
    fs::write(&index.snapshot, b"garbage").unwrap();
    index.start();
    index.wait_state(IndexState::UpToDate);
    assert_eq!(ready(&index, "a"), 110);
}

#[test]
fn blur_writes_the_snapshot_only_when_changed() {
    let index = up_to_date_index();
    let written = fs::metadata(&index.snapshot).unwrap().modified().unwrap();

    index.service().window_focus_changed(false);
    index.service().flush_index();
    assert_eq!(
        fs::metadata(&index.snapshot).unwrap().modified().unwrap(),
        written
    );

    fs::write(index.path("s/new.bin"), vec![0; 2]).unwrap();
    index.platform.emit(vec![index.raw_event("s", 4242)]);
    index.service().window_focus_changed(false);
    index.service().flush_index();
    let saved = persist::load(&index.snapshot).expect("snapshot");
    assert_eq!(saved.meta.event_id, 4242);
    let subtree = saved.tree.total(&index.path("s")).expect("s");
    assert_eq!(subtree.bytes, 7);
}

#[test]
fn a_failed_stream_makes_the_index_unavailable_and_routes_manually() {
    let mut index = Harness::new();
    index.platform.fail_stream();
    index.start();
    wait_until(WAIT_TIMEOUT, "unavailable", || {
        index.state() == IndexState::Unavailable
    });
    let status = index.service().folder_size_index_status();
    assert!(!status.is_available);
    assert_eq!(status.backend, IndexBackend::MacIndex);
    assert_eq!(
        index
            .service()
            .choose_backend_for_path(&index.path("a"), &[]),
        SizeBackend::Manual
    );
    let answer = index.answer_for("a", RequestMode::Manual);
    assert_eq!(answer.source, SizeSource::Manual);
    index.service().flush_index();
    assert!(!index.snapshot.exists());
}

#[test]
fn missing_and_failed_walks_report_errors() {
    let index = up_to_date_index();
    let missing = index.answer_for("never/there", RequestMode::Auto);
    assert_eq!(missing.state, SizeStateKind::Error);

    // A cancelled boost answers nothing.
    index.blocker.block(&index.path("a"));
    let cancelled = index.request(&["a"], RequestMode::Refresh);
    wait_until(WAIT_TIMEOUT, "boost running", || index.opened("a"));
    assert_eq!(index.service().cancel_many(&[index.key("a")]), 1);
    assert!(index.service().cancel(&index.key("unrelated")).eq(&false));
    index.blocker.release(&index.path("a"));
    let after = index.request(&["s"], RequestMode::Refresh);
    terminal(&after, &index.key("s"));
    assert!(
        cancelled
            .lock()
            .unwrap()
            .iter()
            .all(|update| update.state == SizeStateKind::Calculating)
    );
}

#[test]
fn excluded_paths_are_never_indexed_walked_or_watched() {
    let mut index = Harness::new();
    index.excluded = vec![index.path("s")];
    index.start();
    index.wait_state(IndexState::UpToDate);
    assert!(!index.opened("s"));
    assert_eq!(ready(&index, ""), fresh_total(&index.root) - 1000 - 5);
    assert_eq!(
        index
            .service()
            .choose_backend_for_path(&index.path("s"), &[]),
        SizeBackend::Manual
    );
    let auto = index.answer_for("s", RequestMode::Auto);
    assert_eq!(auto.state, SizeStateKind::Unknown);

    index.event("s", ChangeFlags::default());
    index.service().flush_index();
    assert!(!index.opened("s"), "events inside an exclusion are dropped");
}

struct SymlinkedIndex {
    index: Harness,
    outside: PathBuf,
}

fn symlinked_index() -> SymlinkedIndex {
    let mut index = Harness::new();
    let outside = index.root.parent().unwrap().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("o.bin"), vec![0; 9]).unwrap();
    for (link, target) in [
        ("link-a", index.path("a")),
        ("link-docs", index.path("home/Documents")),
        ("link-out", outside.clone()),
        ("link-file", index.path("top.bin")),
        ("link-gone", index.path("nowhere")),
        ("loop-1", index.path("loop-2")),
        ("loop-2", index.path("loop-1")),
    ] {
        symlink(target, index.path(link)).unwrap();
    }
    index.start();
    index.wait_state(IndexState::UpToDate);
    // Walks never follow links, so the root counts `a` once.
    assert_eq!(ready(&index, ""), fresh_total(&index.root) - 1000);
    index.forget_opened_folders();
    SymlinkedIndex { index, outside }
}

struct ExpectedAnswer {
    relative: &'static str,
    mode: RequestMode,
    state: SizeStateKind,
    source: SizeSource,
    size_bytes: Option<u64>,
}

fn assert_answers(index: &Harness, expected_answers: &[ExpectedAnswer]) {
    for expected in expected_answers {
        let update = index.answer_for(expected.relative, expected.mode);
        assert_eq!(
            (update.state, update.source, update.size_bytes),
            (expected.state, expected.source, expected.size_bytes),
            "{} {:?}",
            expected.relative,
            expected.mode
        );
    }
}

#[test]
fn symlinked_folders_inside_the_index_are_served_from_the_index() {
    let SymlinkedIndex { index, .. } = symlinked_index();
    use RequestMode::Auto;
    use SizeSource::Index;
    use SizeStateKind::Ready;
    assert_answers(
        &index,
        &[
            ExpectedAnswer {
                relative: "link-a",
                mode: Auto,
                state: Ready,
                source: Index,
                size_bytes: Some(110),
            },
            ExpectedAnswer {
                relative: "link-a/b",
                mode: Auto,
                state: Ready,
                source: Index,
                size_bytes: Some(100),
            },
        ],
    );
    assert!(
        index.opened.lock().unwrap().is_empty(),
        "served from the index"
    );
}

#[test]
fn a_symlink_into_an_unvisited_protected_folder_is_never_read() {
    let SymlinkedIndex { index, .. } = symlinked_index();
    use RequestMode::{Auto, Manual};
    use SizeSource::Index;
    use SizeStateKind::Unknown;
    assert_answers(
        &index,
        &[
            ExpectedAnswer {
                relative: "link-docs",
                mode: Auto,
                state: Unknown,
                source: Index,
                size_bytes: None,
            },
            ExpectedAnswer {
                relative: "link-docs",
                mode: Manual,
                state: Unknown,
                source: Index,
                size_bytes: None,
            },
        ],
    );
    assert!(!index.opened("home/Documents"));
}

#[test]
fn symlinks_leaving_the_index_are_walked_only_on_manual_requests() {
    let SymlinkedIndex { index, .. } = symlinked_index();
    use RequestMode::{Auto, Manual};
    use SizeSource::Manual as Walked;
    use SizeStateKind::{Error, Ready, Unknown};
    assert_answers(
        &index,
        &[
            ExpectedAnswer {
                relative: "link-out",
                mode: Auto,
                state: Unknown,
                source: Walked,
                size_bytes: None,
            },
            ExpectedAnswer {
                relative: "link-out",
                mode: Manual,
                state: Ready,
                source: Walked,
                size_bytes: Some(9),
            },
            ExpectedAnswer {
                relative: "link-file",
                mode: Auto,
                state: Unknown,
                source: Walked,
                size_bytes: None,
            },
            ExpectedAnswer {
                relative: "link-file",
                mode: Manual,
                state: Ready,
                source: Walked,
                size_bytes: Some(0),
            },
            ExpectedAnswer {
                relative: "link-gone",
                mode: Auto,
                state: Unknown,
                source: Walked,
                size_bytes: None,
            },
            ExpectedAnswer {
                relative: "link-gone",
                mode: Manual,
                state: Error,
                source: Walked,
                size_bytes: None,
            },
            ExpectedAnswer {
                relative: "loop-1",
                mode: Manual,
                state: Error,
                source: Walked,
                size_bytes: None,
            },
        ],
    );
}

#[test]
fn a_subscribed_symlink_row_follows_its_target_live_total() {
    let SymlinkedIndex { index, outside } = symlinked_index();
    // A subscribed link row follows its target's live total; paths outside
    // the index are never resolved.
    index.service().set_subscriptions(PaneSubscriptions {
        pane_id: LEFT_PANE.into(),
        current_path: Some(index.key("")),
        folders: vec![index.key("link-a"), outside.to_string_lossy().into_owned()],
    });
    wait_until(WAIT_TIMEOUT, "link subscribed", || {
        index.has_live_update("link-a")
    });
    fs::write(index.path("a/more.bin"), vec![0; 40]).unwrap();
    index.event("a", ChangeFlags::default());
    wait_until(WAIT_TIMEOUT, "link live update", || {
        index.has_live_size("link-a", 150)
    });
}

#[test]
fn platform_helpers_list_stream_exclusions_and_protected_folders() {
    let home = Path::new(TEST_HOME);
    assert_eq!(protected_roots(home).len(), 7);
    assert!(protected_roots(home).contains(&home.join("Library/Mobile Documents")));
    let excluded = stream_exclusions(home);
    assert!(
        excluded.len() <= MAX_FSEVENTS_EXCLUSIONS,
        "FSEvents takes at most eight"
    );
    for path in ["/Volumes", "/dev"] {
        assert!(excluded.contains(&PathBuf::from(path)), "{path}");
    }
    // Data-volume events may arrive under `/System/Volumes/Data`.
    assert!(!excluded.iter().any(|path| path.starts_with("/System")));
    assert!(excluded.contains(&home.join("Library/Caches")));
    assert_eq!(
        normalize(Path::new(DATA_VOLUME_PREFIX)),
        PathBuf::from(DATA_VOLUME_PREFIX)
    );
    assert_eq!(normalize(Path::new(TEST_HOME)), PathBuf::from(TEST_HOME));
}

/// The protected roots search must hide right now.
fn blocked_now(index: &Harness) -> Vec<PathBuf> {
    index
        .service()
        .folder_size_index()
        .expect("index attached")
        .read_index(|view| view.blocked.to_vec())
        .expect("readable")
}

#[test]
fn search_reads_the_tree_hiding_protected_roots_until_visited() {
    let index = up_to_date_index();
    let tree_index = index.service().folder_size_index().expect("index attached");
    let nodes = tree_index
        .read_index(|view| view.tree.node_count())
        .expect("readable");
    assert!(nodes >= 5, "{nodes}");
    assert_eq!(blocked_now(&index), vec![index.path("home/Documents")]);

    let mut seen = Vec::new();
    FolderTreeSource::read(tree_index.as_ref(), &mut |view| {
        seen = view.blocked.to_vec();
    })
    .expect("search read");
    assert_eq!(seen, vec![index.path("home/Documents")]);

    index.subscribe(Subscription {
        pane_id: LEFT_PANE,
        current: Some("home/Documents/inner"),
        folders: &[],
    });
    wait_until(WAIT_TIMEOUT, "documents visited", || {
        blocked_now(&index).is_empty()
    });
}

#[test]
fn full_disk_access_shows_every_protected_root_to_search() {
    let mut index = Harness::new();
    index.platform.set_full_disk_access(true);
    index.start();
    index.service().window_focus_changed(true);
    wait_until(WAIT_TIMEOUT, "access detected", || {
        blocked_now(&index).is_empty()
    });
}

#[test]
fn search_cannot_read_an_index_whose_stream_failed() {
    let mut index = Harness::new();
    index.platform.fail_stream();
    index.start();
    wait_until(WAIT_TIMEOUT, "unavailable", || {
        index.state() == IndexState::Unavailable
    });
    let tree_index = index.service().folder_size_index().expect("index attached");
    assert_eq!(
        tree_index.read_index(|_| ()).map(|_| ()),
        Err(TreeUnavailable::Unavailable)
    );
    assert_eq!(
        FolderTreeSource::read(tree_index.as_ref(), &mut |_| {}),
        Err(SearchError::Unavailable)
    );
}

#[test]
fn search_finds_folders_and_files_through_the_live_index() {
    let index = up_to_date_index();
    let search = SearchService::new(SearchBackend::from_sizes(index.service()), None);
    assert_eq!(search.capabilities().backend, SearchBackendKind::MacIndex);
    assert!(!search.capabilities().folders_only);
    let page = live_search(&search, "home", SearchScope::All);
    assert!(
        page.items.iter().any(|hit| hit.path == index.key("home")),
        "{page:?}"
    );
    let files = live_search(&search, "b.bin", SearchScope::Files);
    assert!(
        files
            .items
            .iter()
            .any(|hit| hit.path == index.key("a/b/b.bin")),
        "{files:?}"
    );
    assert!(files.items.iter().all(|hit| !hit.is_dir));
    let protected = live_search(&search, "secret", SearchScope::Files);
    assert_eq!(protected.total, 0, "protected roots hide their files");
}

#[test]
fn try_again_with_a_still_failing_stream_stays_unavailable_and_reports_it() {
    let mut index = Harness::new();
    index.platform.fail_stream();
    index.start();
    wait_until(WAIT_TIMEOUT, "unavailable", || {
        index.state() == IndexState::Unavailable
    });
    let reported = index.statuses.lock().unwrap().len();

    assert_eq!(index.service().retry_folder_size_index(), Ok(()));

    assert_eq!(index.state(), IndexState::Unavailable);
    assert_eq!(index.platform.stream_starts().len(), 2);
    let statuses = index.statuses.lock().unwrap().clone();
    assert_eq!(statuses.len(), reported + 1, "the failed retry is reported");
    assert_eq!(
        statuses.last().map(|status| status.state),
        Some(IndexState::Unavailable)
    );
}

#[test]
fn try_again_after_the_stream_recovers_starts_the_full_scan() {
    let mut index = Harness::new();
    index.platform.fail_stream();
    index.start();
    wait_until(WAIT_TIMEOUT, "unavailable", || {
        index.state() == IndexState::Unavailable
    });
    index.platform.restore_stream();

    assert_eq!(index.service().retry_folder_size_index(), Ok(()));

    index.wait_state(IndexState::UpToDate);
    let states: Vec<IndexState> = index
        .statuses
        .lock()
        .unwrap()
        .iter()
        .map(|status| status.state)
        .collect();
    assert!(states.contains(&IndexState::Indexing), "{states:?}");
    assert!(index.service().folder_size_index_status().is_available);
    assert_eq!(ready(&index, "a"), 110);
    assert_eq!(index.service().retry_folder_size_index(), Ok(()));
    assert_eq!(
        index.platform.stream_starts().len(),
        2,
        "a running stream is kept"
    );
}

#[test]
fn try_again_resumes_from_the_saved_snapshot_when_it_is_resumable() {
    let mut index = up_to_date_index();
    index.stop();

    index.platform.fail_stream();
    index.start();
    wait_until(WAIT_TIMEOUT, "unavailable", || {
        index.state() == IndexState::Unavailable
    });
    index.platform.restore_stream();
    index.platform.set_event_id(300);
    index.forget_opened_folders();

    assert_eq!(index.service().retry_folder_size_index(), Ok(()));

    index.wait_state(IndexState::Updating);
    assert_eq!(index.platform.stream_starts().last(), Some(&Some(100)));
    index.platform.emit(vec![index.history_done_event(300)]);
    index.wait_state(IndexState::UpToDate);
    assert!(!index.opened(""), "no full rescan");
}
