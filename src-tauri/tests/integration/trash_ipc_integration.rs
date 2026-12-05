use std::fs;

use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::{DeleteFromTrashRequest, RestoreTrashRequest, TrashEntriesRequest};
use tempfile::tempdir;

use crate::common::fs_fixtures::TempTree;
use crate::common::trash::{FakeTrashOverride, isolated_fake_trash};

#[test]
fn list_restore_and_empty_round_trip_through_the_command_layer() {
    let _isolated_trash = isolated_fake_trash();

    let source = tempdir().expect("source dir");
    let file = source.path().join("round-trip.txt");
    fs::write(&file, b"payload").expect("file");

    commands::move_to_trash(TrashEntriesRequest {
        paths: vec![file.to_string_lossy().into_owned()],
    })
    .expect("move to trash");

    let listed = commands::list_trash().expect("list trash");
    assert_eq!(listed.entries.len(), 1);
    assert_eq!(listed.entries[0].name, "round-trip.txt");
    assert_eq!(
        listed.entries[0].original_path.as_deref(),
        Some(file.to_string_lossy().as_ref())
    );

    commands::restore_from_trash(RestoreTrashRequest {
        ids: vec![listed.entries[0].id.clone()],
    })
    .expect("restore from trash");
    assert!(file.exists());
    assert!(
        commands::list_trash()
            .expect("list after restore")
            .entries
            .is_empty()
    );

    commands::move_to_trash(TrashEntriesRequest {
        paths: vec![file.to_string_lossy().into_owned()],
    })
    .expect("move to trash again");
    assert_eq!(
        commands::list_trash()
            .expect("list before empty")
            .entries
            .len(),
        1
    );

    commands::empty_trash().expect("empty trash");
    assert!(
        commands::list_trash()
            .expect("list after empty")
            .entries
            .is_empty()
    );
}

#[test]
fn restore_from_trash_surfaces_errors_for_unknown_ids() {
    let _isolated_trash = isolated_fake_trash();

    let error = commands::restore_from_trash(RestoreTrashRequest {
        ids: vec!["missing".to_string()],
    })
    .expect_err("unknown id");

    assert!(error.contains("Failed to restore items from trash"));
}

#[test]
fn delete_from_trash_removes_the_item_through_the_command_layer() {
    let _isolated_trash = isolated_fake_trash();

    let source = tempdir().expect("source dir");
    let file = source.path().join("delete-me.txt");
    fs::write(&file, b"payload").expect("file");

    commands::move_to_trash(TrashEntriesRequest {
        paths: vec![file.to_string_lossy().into_owned()],
    })
    .expect("move to trash");

    let listed = commands::list_trash().expect("list trash");
    assert_eq!(listed.entries.len(), 1);

    commands::delete_from_trash(DeleteFromTrashRequest {
        ids: vec![listed.entries[0].id.clone()],
    })
    .expect("delete from trash");

    assert!(
        commands::list_trash()
            .expect("list after delete")
            .entries
            .is_empty()
    );
}

#[test]
fn delete_from_trash_surfaces_errors_for_unknown_ids() {
    let _isolated_trash = isolated_fake_trash();

    let error = commands::delete_from_trash(DeleteFromTrashRequest {
        ids: vec!["missing".to_string()],
    })
    .expect_err("unknown id");

    assert!(error.contains("Failed to permanently delete items from trash"));
}

#[test]
fn list_trash_surfaces_errors_when_the_fake_trash_override_is_a_file() {
    let fixture = TempTree::new();
    let blocker = fixture.root().join("not-a-directory");
    fs::write(&blocker, b"blocker").expect("blocker file");
    let _blocked_trash = FakeTrashOverride::install(&blocker);

    let error = commands::list_trash().expect_err("file override should fail");

    assert!(error.contains("Failed to list trash"));
}
