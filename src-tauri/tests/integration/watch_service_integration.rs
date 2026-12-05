use std::fs;
use std::path::Path;
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::Duration;

use axopane_lib::fs as app_fs;
use axopane_lib::watch::{
    TabWatchArm, WatchEmitters, WatchService, WatchTarget, create_runtime,
    forward_notify_result_with_before_lock_for_tests, insert_tab_for_tests, snapshot_for_target,
    tab_snapshot_for_tests, while_tabs_locked_for_tests,
};
use notify::event::CreateKind;
use notify::{Event, EventKind};

use crate::common::fs_fixtures::TempTree;
use crate::common::watch::{RecordingEmitters, noop_emitters, watch_target, watched_tab};
use crate::common::{LEFT_TAB, RIGHT_TAB};

fn canonical_display_path(path: &Path) -> String {
    app_fs::display_path_from_path(&std::fs::canonicalize(path).expect("canonical path"))
}

fn target(tab_id: &str, path: &Path) -> WatchTarget {
    WatchTarget {
        tab_id: tab_id.to_string(),
        path: canonical_display_path(path),
        ..watch_target(path)
    }
}

#[test]
fn set_tab_watch_records_the_current_listing_as_the_tab_baseline() {
    let fixture = TempTree::new();
    let root = fixture.root();
    fixture.write("alpha.txt", "alpha");
    fixture.write("beta.txt", "beta");

    let service = WatchService::default();
    let watch_target = target(RIGHT_TAB, root);

    service
        .set_tab_watch(watched_tab(watch_target.clone()), noop_emitters())
        .expect("set watch");

    let baseline =
        tab_snapshot_for_tests(&service, &watch_target.tab_id).expect("tab baseline recorded");
    assert!(baseline.keys().any(|path| path.ends_with("alpha.txt")));
    assert!(baseline.keys().any(|path| path.ends_with("beta.txt")));
}

#[test]
fn replacing_a_same_pane_watch_discards_the_previous_tab_snapshot() {
    let fixture = TempTree::new();
    let left_a = fixture.root().join("left-a");
    let left_b = fixture.root().join("left-b");
    fs::create_dir_all(&left_a).expect("left a");
    fs::create_dir_all(&left_b).expect("left b");
    fs::write(left_a.join("stale.txt"), "stale").expect("stale");
    fs::write(left_b.join("fresh.txt"), "fresh").expect("fresh");

    let service = WatchService::default();

    service
        .set_tab_watch(watched_tab(target(LEFT_TAB, &left_a)), noop_emitters())
        .expect("set first watch");
    service
        .set_tab_watch(watched_tab(target("left-2", &left_b)), noop_emitters())
        .expect("replace same pane watch");

    assert!(
        tab_snapshot_for_tests(&service, LEFT_TAB).is_none(),
        "the previous left-pane tab should be discarded when a new left-pane watch replaces it"
    );

    let replacement = tab_snapshot_for_tests(&service, "left-2").expect("replacement baseline");
    assert!(replacement.keys().any(|path| path.ends_with("fresh.txt")));
    assert!(!replacement.keys().any(|path| path.ends_with("stale.txt")));
}

#[test]
fn clearing_watches_removes_all_recorded_tab_snapshots() {
    let fixture = TempTree::new();
    let root = fixture.root();
    fixture.write("keep.txt", "keep");

    let service = WatchService::default();
    let watch_target = target(LEFT_TAB, root);

    service
        .set_tab_watch(watched_tab(watch_target.clone()), noop_emitters())
        .expect("set watch");
    assert!(tab_snapshot_for_tests(&service, &watch_target.tab_id).is_some());

    service
        .set_tab_watch(TabWatchArm::disarm(), noop_emitters())
        .expect("clear watches");

    assert!(tab_snapshot_for_tests(&service, &watch_target.tab_id).is_none());
}

#[test]
fn reconcile_emits_refresh_patch_for_missed_directory_changes() {
    let fixture = TempTree::new();
    let root = fixture.root();
    fixture.write("old.txt", "old");

    let service = WatchService::default();
    let watch_target = target(LEFT_TAB, root);

    service
        .set_tab_watch(watched_tab(watch_target.clone()), noop_emitters())
        .expect("set watch");

    let recording = RecordingEmitters::default();

    service.reconcile(recording.emitters());
    assert!(recording.has_no_patches());
    assert!(recording.has_no_errors());

    fs::remove_file(root.join("old.txt")).expect("remove old");
    fixture.dir("fresh");

    service.reconcile(recording.emitters());

    assert!(recording.has_no_errors());
    let patches = recording.patches.lock().expect("patches lock");
    let patch = patches
        .iter()
        .find(|patch| patch.path == watch_target.path)
        .expect("refresh patch for watched path");
    assert_eq!(patch.reason, "refresh");
    assert!(patch.removed.iter().any(|path| path.ends_with("old.txt")));
    assert!(
        patch
            .changed
            .iter()
            .filter(|change| change.path.ends_with("fresh"))
            .any(|change| change.entry.as_ref().is_some_and(|entry| entry.is_dir))
    );

    let baseline =
        tab_snapshot_for_tests(&service, &watch_target.tab_id).expect("tab baseline refreshed");
    assert!(!baseline.keys().any(|path| path.ends_with("old.txt")));
    assert!(baseline.keys().any(|path| path.ends_with("fresh")));
}

#[test]
fn notify_callback_recovers_a_mutation_after_tabs_lock_contention() {
    let fixture = TempTree::new();
    let root = fixture.root();
    let watch_target = target(LEFT_TAB, root);
    let (patch_sender, patch_receiver) = mpsc::channel();
    let mut runtime = create_runtime(WatchEmitters {
        patch: Arc::new(move |patch| patch_sender.send(patch).expect("patch receiver")),
        error: Arc::new(|_, error| panic!("unexpected watch error: {error}")),
    })
    .expect("watch runtime");
    let snapshot = snapshot_for_target(&watch_target).expect("initial snapshot");
    insert_tab_for_tests(&mut runtime, watch_target.clone(), snapshot);
    let runtime = Arc::new(runtime);

    let added = root.join("arrived.txt");
    fs::write(&added, "arrived").expect("added file");
    let (before_lock_sender, before_lock_receiver) = mpsc::channel();
    let (completed_sender, completed_receiver) = mpsc::channel();
    let (handle_sender, handle_receiver) = mpsc::channel();
    while_tabs_locked_for_tests(&runtime, || {
        let callback_runtime = Arc::clone(&runtime);
        let callback = thread::spawn(move || {
            forward_notify_result_with_before_lock_for_tests(
                &callback_runtime,
                Ok(Event::new(EventKind::Create(CreateKind::File)).add_path(added)),
                || before_lock_sender.send(()).expect("before-lock receiver"),
            );
            completed_sender.send(()).expect("completion receiver");
        });
        handle_sender
            .send(callback)
            .expect("callback handle receiver");
        before_lock_receiver
            .recv_timeout(Duration::from_secs(1))
            .expect("callback reached its registration snapshot");
        assert!(
            completed_receiver.try_recv().is_err(),
            "callback must wait rather than silently discard its event"
        );
    });
    completed_receiver
        .recv_timeout(Duration::from_secs(1))
        .expect("callback completed after lock release");
    let callback = handle_receiver.recv().expect("callback handle");
    callback.join().expect("callback thread");

    let patch = patch_receiver
        .recv_timeout(Duration::from_secs(1))
        .expect("callback event must not be dropped while tab state is busy");
    assert_eq!(patch.path, watch_target.path);
    assert!(
        patch
            .changed
            .iter()
            .any(|entry| entry.path.ends_with("arrived.txt"))
    );
}
