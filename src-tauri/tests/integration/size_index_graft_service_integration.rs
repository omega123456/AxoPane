use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::atomic::Ordering;

use axopane_lib::size::index::HEAP_BATCH_RECORDS;
use axopane_lib::size::index::persist::{self, ChangeFlags, Snapshot};
use axopane_lib::size::{IndexState, RequestMode, SizeStateKind};

use crate::common::size_index::{
    Harness, LOW_POWER, NORMAL_POWER, barrier, base_segment, blur,
    create_more_folders_than_a_small_overlay_holds, files_on_disk, fresh_total, indexed_names,
    indexing_runs, is_up_to_date_after_runs, owned, saved, scan_and_save, terminal,
};
use crate::common::wait::{WAIT_TIMEOUT, wait_until};

const SPILL_EVERY_SECOND_FOLDER: usize = 1;

fn saved_a_base_mid_scan(snapshot: &Snapshot) -> bool {
    let has_base = !snapshot.segments.is_empty();
    snapshot.meta.full_scan_running && has_base
}
const EVENT_ID: u64 = 500;
const MORE_EVENTS_THAN_A_WALK_LOGS: usize = 1_100;
const READ_ONLY: u32 = 0o555;
const WRITABLE: u32 = 0o755;
const ORPHAN_WALK_SPILL: &str = "walk-spill-000099.bin.run0";

fn deep_harness() -> Harness {
    let mut index = Harness::new();
    fs::create_dir_all(index.path("a/b/c/d")).unwrap();
    fs::write(index.path("a/b/c/c.bin"), vec![0; 20]).unwrap();
    fs::write(index.path("a/b/c/d/d.bin"), vec![0; 40]).unwrap();
    index.batching.heap_records = SPILL_EVERY_SECOND_FOLDER;
    index
}

fn times_opened(index: &Harness, relative: &str) -> usize {
    let path = index.path(relative);
    index
        .opened
        .lock()
        .unwrap()
        .iter()
        .filter(|opened| **opened == path)
        .count()
}

fn set_mode(path: &Path, mode: u32) {
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

#[test]
fn a_first_scan_grafts_subtrees_larger_than_the_heap_batch() {
    let mut index = deep_harness();
    scan_and_save(&mut index);

    for relative in ["a", "a/b", "a/b/c", "a/b/c/d"] {
        assert_eq!(
            indexed_names(&index, relative),
            files_on_disk(&index.path(relative)),
            "{relative}"
        );
    }
    let answer = index.answer_for("a", RequestMode::Refresh);
    assert_eq!(answer.state, SizeStateKind::Ready);
    assert_eq!(answer.size_bytes, Some(fresh_total(&index.path("a"))));
    assert!(!saved(&index).meta.full_scan_running);
}

#[test]
fn a_large_refresh_is_grafted_kept_in_the_manifest_and_survives_a_relaunch() {
    let mut index = deep_harness();
    index.platform.set_event_id(EVENT_ID);
    scan_and_save(&mut index);
    let base = base_segment(&index);
    fs::write(index.path("a/b/c/d/new.bin"), vec![0; 10]).unwrap();

    let answer = index.answer_for("a/b/c", RequestMode::Refresh);
    assert_eq!(answer.state, SizeStateKind::Ready);
    assert_eq!(answer.size_bytes, Some(fresh_total(&index.path("a/b/c"))));
    assert_eq!(
        indexed_names(&index, "a/b/c/d"),
        owned(&["d.bin", "new.bin"])
    );
    blur(&index);
    let segments = saved(&index).segments;
    assert_eq!(segments.len(), 2, "the base plus the graft");
    assert_eq!(segments[0], base);

    index.relaunch();
    assert_eq!(index.platform.stream_starts().last(), Some(&Some(EVENT_ID)));
    index.finish_replay();
    index.wait_state(IndexState::UpToDate);
    assert_eq!(indexing_runs(&index), 0, "no rescan");
    assert_eq!(
        indexed_names(&index, "a/b/c/d"),
        owned(&["d.bin", "new.bin"])
    );
    let folder_a = index.path("a");
    let total = index
        .service()
        .folder_size_index()
        .expect("index attached")
        .read_index(|view| view.tree.total(&folder_a).map(|total| total.bytes))
        .expect("readable");
    assert_eq!(total, Some(fresh_total(&folder_a)));
}

#[test]
fn an_event_inside_a_running_walk_is_applied_again_after_the_graft() {
    let mut index = deep_harness();
    scan_and_save(&mut index);
    index.forget_opened_folders();
    index.blocker.block(&index.path("a/b/c/d"));
    let updates = index.request(&["a/b/c"], RequestMode::Refresh);
    wait_until(WAIT_TIMEOUT, "the walk lists c and reaches d", || {
        index.opened("a/b/c/d")
    });

    fs::write(index.path("a/b/c/late.bin"), b"late").unwrap();
    index.event("a/b/c", ChangeFlags::default());
    barrier(&index);
    index.blocker.release(&index.path("a/b/c/d"));
    let update = terminal(&updates, &index.key("a/b/c"));

    assert_eq!(update.state, SizeStateKind::Ready);
    assert_eq!(
        indexed_names(&index, "a/b/c"),
        owned(&["c.bin", "late.bin"])
    );
    assert_eq!(update.size_bytes, Some(fresh_total(&index.path("a/b/c"))));
}

#[test]
fn too_many_events_inside_a_running_walk_requeue_the_walk() {
    let mut index = deep_harness();
    scan_and_save(&mut index);
    index.forget_opened_folders();
    index.blocker.block(&index.path("a/b/c/d"));
    let updates = index.request(&["a/b/c"], RequestMode::Refresh);
    wait_until(WAIT_TIMEOUT, "the walk reaches d", || {
        index.opened("a/b/c/d")
    });

    let events = (0..MORE_EVENTS_THAN_A_WALK_LOGS)
        .map(|number| index.raw_event(&format!("a/b/c/gone-{number}"), EVENT_ID))
        .collect();
    assert!(index.platform.emit(events));
    barrier(&index);
    index.blocker.release(&index.path("a/b/c/d"));
    terminal(&updates, &index.key("a/b/c"));

    wait_until(
        WAIT_TIMEOUT,
        "the walk runs again in the background",
        || times_opened(&index, "a/b/c") == 2,
    );
    index.wait_state(IndexState::UpToDate);
}

#[test]
fn a_graft_that_cannot_be_written_reports_an_error_and_keeps_the_index() {
    let mut index = deep_harness();
    scan_and_save(&mut index);
    let before = indexed_names(&index, "a/b/c/d");
    let cache = index.cache_directory();

    set_mode(&cache, READ_ONLY);
    let failed = index.answer_for("a/b/c", RequestMode::Refresh).state;
    set_mode(&cache, WRITABLE);

    assert_eq!(failed, SizeStateKind::Error);
    assert_eq!(indexed_names(&index, "a/b/c/d"), before);
    let answer = index.answer_for("a/b/c", RequestMode::Refresh);
    assert_eq!(answer.state, SizeStateKind::Ready);
    assert_eq!(answer.size_bytes, Some(fresh_total(&index.path("a/b/c"))));
}

#[test]
fn a_quit_mid_scan_resumes_only_the_unscanned_subtrees() {
    let mut index = deep_harness();
    index.batching.heap_records = HEAP_BATCH_RECORDS;
    index.platform.set_event_id(EVENT_ID);
    index.blocker.block(&index.path("a/b/c"));
    index.start();
    wait_until(WAIT_TIMEOUT, "the scan reaches the subtree c", || {
        index.opened("a/b/c")
    });
    index.signal_power(LOW_POWER);
    index.wait_state(IndexState::Paused);
    index.blocker.release(&index.path("a/b/c"));
    wait_until(WAIT_TIMEOUT, "walk parked", || {
        index.parked.load(Ordering::SeqCst) > 0
    });
    index.service().flush_index();
    assert!(saved(&index).meta.full_scan_running);
    fs::write(index.cache_directory().join(ORPHAN_WALK_SPILL), b"run").unwrap();

    index.relaunch();
    assert!(!index.cache_directory().join(ORPHAN_WALK_SPILL).exists());
    index.signal_power(NORMAL_POWER);
    index.finish_replay();
    wait_until(WAIT_TIMEOUT, "the resumed scan finished", || {
        is_up_to_date_after_runs(&index, 1)
    });

    assert!(!index.opened(""), "the top levels are not listed again");
    assert!(index.opened("a/b/c"));
    assert_eq!(indexed_names(&index, "a/b/c/d"), owned(&["d.bin"]));
    blur(&index);
    assert!(!saved(&index).meta.full_scan_running);
}

#[test]
fn a_boost_on_an_unindexed_folder_grafts_it_and_keeps_its_indexed_children() {
    let mut index = deep_harness();
    scan_and_save(&mut index);
    index.signal_power(LOW_POWER);
    fs::create_dir_all(index.path("p/kept")).unwrap();
    fs::create_dir_all(index.path("p/q/r")).unwrap();
    fs::write(index.path("p/kept/kept.bin"), vec![0; 3]).unwrap();
    fs::write(index.path("p/q/r/r.bin"), vec![0; 30]).unwrap();
    fs::write(index.path("p/p.bin"), vec![0; 300]).unwrap();
    index.event("", ChangeFlags::default());
    barrier(&index);

    let kept_state = index.answer_for("p/kept", RequestMode::Auto).state;
    assert_eq!(kept_state, SizeStateKind::Ready);
    index.forget_opened_folders();
    let answer = index.answer_for("p", RequestMode::Auto);

    assert_eq!(answer.state, SizeStateKind::Ready);
    assert_eq!(answer.size_bytes, Some(fresh_total(&index.path("p"))));
    assert!(
        !index.opened("p/kept"),
        "the indexed child is not walked again"
    );
    assert_eq!(indexed_names(&index, "p/kept"), owned(&["kept.bin"]));
    assert_eq!(indexed_names(&index, "p/q/r"), owned(&["r.bin"]));
    blur(&index);
    assert!(saved(&index).segments.len() > 1, "the walk of p is a graft");
    index.signal_power(NORMAL_POWER);
}

#[test]
fn a_full_scan_batch_that_cannot_be_written_is_walked_again() {
    let mut index = deep_harness();
    index.batching.heap_records = HEAP_BATCH_RECORDS;
    let cache = index.cache_directory();
    fs::create_dir_all(&cache).unwrap();
    set_mode(&cache, READ_ONLY);
    index.start();
    let scanned = || index.state() == IndexState::UpToDate && indexing_runs(&index) == 1;
    wait_until(WAIT_TIMEOUT, "the scan finished", scanned);
    set_mode(&cache, WRITABLE);

    assert!(
        times_opened(&index, "a/b/c") >= 2,
        "the subtree is walked again"
    );
    assert_eq!(indexed_names(&index, "a/b/c/d"), owned(&["d.bin"]));
    let answer = index.answer_for("a", RequestMode::Auto);
    assert_eq!(answer.state, SizeStateKind::Ready);
    assert_eq!(answer.size_bytes, Some(fresh_total(&index.path("a"))));
}

const ONE_FOLDER_PER_FOREST: u64 = 1;

#[test]
fn a_full_scan_flushes_a_forest_whenever_the_batch_is_full() {
    let mut index = deep_harness();
    index.batching.forest_records = ONE_FOLDER_PER_FOREST;
    fs::create_dir_all(index.path("s/t/u")).unwrap();
    fs::write(index.path("s/t/u/u.bin"), vec![0; 9]).unwrap();
    scan_and_save(&mut index);

    assert_eq!(indexed_names(&index, "a/b/c/d"), owned(&["d.bin"]));
    assert_eq!(indexed_names(&index, "s/t/u"), owned(&["u.bin"]));
    for relative in ["a", "s"] {
        let answer = index.answer_for(relative, RequestMode::Auto);
        assert_eq!(answer.state, SizeStateKind::Ready, "{relative}");
        assert_eq!(
            answer.size_bytes,
            Some(fresh_total(&index.path(relative))),
            "{relative}"
        );
    }
}

#[test]
fn a_full_overlay_is_compacted_while_the_scan_is_still_running() {
    let mut index = deep_harness();
    create_more_folders_than_a_small_overlay_holds(&mut index);
    index.blocker.block(&index.path("a/b/c"));
    index.start();
    wait_until(WAIT_TIMEOUT, "the scan reaches the subtree c", || {
        index.opened("a/b/c")
    });

    wait_until(WAIT_TIMEOUT, "a compaction saved a base mid-scan", || {
        persist::load(&index.snapshot).is_some_and(|snapshot| saved_a_base_mid_scan(&snapshot))
    });
    index.blocker.release(&index.path("a/b/c"));
    index.wait_state(IndexState::UpToDate);
    assert_eq!(indexed_names(&index, "a/b/c/d"), owned(&["d.bin"]));
}
