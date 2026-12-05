use std::fs;

use axopane_lib::trash::{
    delete_from_trash_for_tests, empty_trash_for_tests, list_trash_for_tests,
    move_to_trash_into_for_tests, restore_from_trash_for_tests,
};

use crate::common::trash::TrashFixture;

fn block_manifest_commit(trash_dir: &std::path::Path) {
    fs::create_dir(trash_dir.join(".axopane-trash-manifest.json.tmp"))
        .expect("make the atomic manifest temp path unavailable");
}

#[test]
fn restore_loads_once_and_defers_its_single_manifest_commit_until_the_batch_finishes() {
    let TrashFixture { sources, trash } = TrashFixture::new();
    let first = sources.root().join("first.txt");
    let second = sources.root().join("second.txt");
    fs::write(&first, b"one").expect("first source");
    fs::write(&second, b"two").expect("second source");
    move_to_trash_into_for_tests(
        &[
            first.to_string_lossy().into_owned(),
            second.to_string_lossy().into_owned(),
        ],
        trash.root(),
    )
    .expect("populate fake trash");
    block_manifest_commit(trash.root());

    let error = restore_from_trash_for_tests(
        &["first.txt".to_string(), "second.txt".to_string()],
        trash.root(),
    )
    .expect_err("the sole final manifest commit is blocked");

    assert!(!error.is_empty());
    assert!(first.exists());
    assert!(second.exists());
    assert!(!trash.root().join("first.txt").exists());
    assert!(!trash.root().join("second.txt").exists());
}

#[test]
fn purge_and_empty_each_finish_filesystem_work_before_one_manifest_commit() {
    let TrashFixture { sources, trash } = TrashFixture::new();
    let first = sources.root().join("first.txt");
    let second = sources.root().join("second.txt");
    fs::write(&first, b"one").expect("first source");
    fs::write(&second, b"two").expect("second source");
    move_to_trash_into_for_tests(
        &[
            first.to_string_lossy().into_owned(),
            second.to_string_lossy().into_owned(),
        ],
        trash.root(),
    )
    .expect("populate fake trash");
    block_manifest_commit(trash.root());

    delete_from_trash_for_tests(
        &["first.txt".to_string(), "second.txt".to_string()],
        trash.root(),
    )
    .expect_err("the sole final manifest commit is blocked");
    assert!(!trash.root().join("first.txt").exists());
    assert!(!trash.root().join("second.txt").exists());

    fs::remove_dir(trash.root().join(".axopane-trash-manifest.json.tmp"))
        .expect("unblock manifest commits");
    empty_trash_for_tests(trash.root()).expect("empty already-purged trash");
    assert!(
        list_trash_for_tests(trash.root())
            .expect("list fake trash")
            .is_empty()
    );
}

#[test]
fn empty_removes_file_and_directory_entries_before_clearing_the_manifest() {
    let TrashFixture { sources, trash } = TrashFixture::new();
    let file = sources.root().join("file.txt");
    let directory = sources.root().join("folder");
    fs::write(&file, b"file").expect("file source");
    fs::create_dir(&directory).expect("directory source");
    fs::write(directory.join("nested.txt"), b"nested").expect("nested source");

    move_to_trash_into_for_tests(
        &[
            file.to_string_lossy().into_owned(),
            directory.to_string_lossy().into_owned(),
        ],
        trash.root(),
    )
    .expect("populate fake trash");

    empty_trash_for_tests(trash.root()).expect("empty fake trash");

    assert!(
        list_trash_for_tests(trash.root())
            .expect("list emptied trash")
            .is_empty()
    );
    assert!(!trash.root().join("file.txt").exists());
    assert!(!trash.root().join("folder").exists());
}
