use std::collections::HashMap;
use std::fs;
use std::sync::{Arc, Mutex};

use axopane_lib::fs::{DirectoryEntry, SortDirection, SortKey};
use axopane_lib::watch::{
    DirPatch, PatchLabel, TabWatchArm, WatchEmitters, WatchService, WatchTarget, diff_entries,
    pane_scope, snapshot_for_target, tab_snapshot_for_tests,
};
use tempfile::tempdir;

fn entry(path: &str, name: &str) -> DirectoryEntry {
    DirectoryEntry {
        id: path.to_string(),
        name: name.to_string(),
        path: path.to_string(),
        is_dir: false,
        icon_data_url: None,
        size_bytes: Some(1),
        item_count: None,
        type_label: "TXT file".to_string(),
        modified_at: None,
        created_at: None,
        attributes: Vec::new(),
        is_hidden: false,
        is_system: false,
    }
}

#[test]
fn helper_scope_and_diff_functions_describe_changes() {
    assert_eq!(pane_scope("left-1"), "left");
    assert_eq!(pane_scope("right"), "right");

    let previous = HashMap::from([
        (
            "C:/before.txt".to_string(),
            entry("C:/before.txt", "before.txt"),
        ),
        ("C:/same.txt".to_string(), entry("C:/same.txt", "same.txt")),
    ]);
    let next = HashMap::from([
        ("C:/same.txt".to_string(), entry("C:/same.txt", "same.txt")),
        (
            "C:/after.txt".to_string(),
            entry("C:/after.txt", "after.txt"),
        ),
    ]);

    let patch = diff_entries(
        PatchLabel {
            tab_id: "left-1",
            path: "C:/",
            reason: "refresh",
        },
        &previous,
        &next,
    );
    assert_eq!(patch.tab_id, "left-1");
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
        tab_id: "left-1".to_string(),
        path: root.to_string_lossy().into_owned(),
        sort_key: SortKey::Name,
        sort_direction: SortDirection::Asc,
        filter: "alpha".to_string(),
        show_hidden: false,
        include_item_counts: true,
    })
    .expect("filtered snapshot");
    assert_eq!(filtered.len(), 1);
    assert!(
        filtered
            .keys()
            .any(|path: &String| path.ends_with("alpha.txt"))
    );

    let with_hidden = snapshot_for_target(&WatchTarget {
        tab_id: "left-1".to_string(),
        path: root.to_string_lossy().into_owned(),
        sort_key: SortKey::Name,
        sort_direction: SortDirection::Asc,
        filter: String::new(),
        show_hidden: true,
        include_item_counts: true,
    })
    .expect("hidden snapshot");
    assert!(
        with_hidden
            .keys()
            .any(|path: &String| path.ends_with(".secret"))
    );
}

fn recording_emitters(patches: &Arc<Mutex<Vec<DirPatch>>>) -> WatchEmitters {
    let recorded = Arc::clone(patches);
    WatchEmitters {
        patch: Arc::new(move |patch| recorded.lock().expect("patches lock").push(patch)),
        error: Arc::new(|_, _| {}),
    }
}

#[test]
fn clearing_watches_stops_future_patch_delivery() {
    let fixture = tempdir().expect("temp dir");
    let root = fixture.path();
    let patches = Arc::new(Mutex::new(Vec::<DirPatch>::new()));
    let service = WatchService::default();

    service
        .set_tab_watch(
            TabWatchArm {
                target: Some(WatchTarget {
                    tab_id: String::from("left-1"),
                    path: root.to_string_lossy().into_owned(),
                    sort_key: SortKey::Name,
                    sort_direction: SortDirection::Asc,
                    filter: String::new(),
                    show_hidden: true,
                    include_item_counts: true,
                }),
                listing_seed_entries: None,
                entries: None,
            },
            recording_emitters(&patches),
        )
        .expect("set watch");
    assert!(tab_snapshot_for_tests(&service, "left-1").is_some());

    service
        .set_tab_watch(
            TabWatchArm::disarm(),
            WatchEmitters {
                patch: Arc::new(|_| {}),
                error: Arc::new(|_, _| {}),
            },
        )
        .expect("clear watches");
    fs::write(root.join("after-clear.txt"), b"x").expect("after clear");
    assert_eq!(tab_snapshot_for_tests(&service, "left-1"), None);

    let reconciled_patches = Arc::new(Mutex::new(Vec::<DirPatch>::new()));
    service.reconcile(recording_emitters(&reconciled_patches));

    assert!(
        reconciled_patches
            .lock()
            .expect("reconciled lock")
            .is_empty()
    );
    assert!(patches.lock().expect("patches lock").is_empty());
}
