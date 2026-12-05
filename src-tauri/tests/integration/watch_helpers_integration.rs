use std::collections::HashMap;
use std::fs;

use axopane_lib::watch::{
    PatchLabel, TabWatchArm, WatchService, WatchTarget, diff_entries, pane_scope,
    snapshot_for_target, tab_snapshot_for_tests,
};
use tempfile::tempdir;

use crate::common::fs_fixtures::directory_entry_fixture;
use crate::common::watch::{RecordingEmitters, noop_emitters, watch_target, watched_tab};
use crate::common::{LEFT_PANE, LEFT_TAB, RIGHT_PANE};

#[test]
fn helper_scope_and_diff_functions_describe_changes() {
    assert_eq!(pane_scope(LEFT_TAB), LEFT_PANE);
    assert_eq!(pane_scope(RIGHT_PANE), RIGHT_PANE);

    let previous = HashMap::from([
        (
            "C:/before.txt".to_string(),
            directory_entry_fixture("C:/before.txt", "before.txt"),
        ),
        (
            "C:/same.txt".to_string(),
            directory_entry_fixture("C:/same.txt", "same.txt"),
        ),
    ]);
    let next = HashMap::from([
        (
            "C:/same.txt".to_string(),
            directory_entry_fixture("C:/same.txt", "same.txt"),
        ),
        (
            "C:/after.txt".to_string(),
            directory_entry_fixture("C:/after.txt", "after.txt"),
        ),
    ]);

    let patch = diff_entries(
        PatchLabel {
            tab_id: LEFT_TAB,
            path: "C:/",
            reason: "refresh",
        },
        &previous,
        &next,
    );
    assert_eq!(patch.tab_id, LEFT_TAB);
    assert_eq!(patch.reason, "refresh");
    assert!(
        patch
            .changed
            .iter()
            .any(|item| item.path.ends_with("after.txt"))
    );
    assert!(
        patch
            .removed
            .iter()
            .any(|path: &String| path.ends_with("before.txt"))
    );
}

#[test]
fn snapshot_helper_respects_filter_and_hidden_flags() {
    let fixture = tempdir().expect("temp dir");
    let root = fixture.path();
    fs::write(root.join("alpha.txt"), b"a").expect("alpha");
    fs::write(root.join("beta.log"), b"b").expect("beta");
    fs::write(root.join(".secret"), b"s").expect("secret");

    let filtered = snapshot_for_target(&WatchTarget {
        filter: "alpha".to_string(),
        show_hidden: false,
        ..watch_target(root)
    })
    .expect("filtered snapshot");
    assert_eq!(filtered.len(), 1);
    assert!(
        filtered
            .keys()
            .any(|path: &String| path.ends_with("alpha.txt"))
    );

    let with_hidden = snapshot_for_target(&watch_target(root)).expect("hidden snapshot");
    assert!(
        with_hidden
            .keys()
            .any(|path: &String| path.ends_with(".secret"))
    );
}

#[test]
fn clearing_watches_stops_future_patch_delivery() {
    let fixture = tempdir().expect("temp dir");
    let root = fixture.path();
    let recording = RecordingEmitters::default();
    let service = WatchService::default();

    service
        .set_tab_watch(watched_tab(watch_target(root)), recording.emitters())
        .expect("set watch");
    assert!(tab_snapshot_for_tests(&service, LEFT_TAB).is_some());

    service
        .set_tab_watch(TabWatchArm::disarm(), noop_emitters())
        .expect("clear watches");
    fs::write(root.join("after-clear.txt"), b"x").expect("after clear");
    assert_eq!(tab_snapshot_for_tests(&service, LEFT_TAB), None);

    let reconciled = RecordingEmitters::default();
    service.reconcile(reconciled.emitters());

    assert!(reconciled.has_no_patches());
    assert!(recording.has_no_patches());
}
