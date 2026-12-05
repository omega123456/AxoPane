use std::fs;

use crate::common::fs_fixtures::TempTree;
use axopane_lib::fs::{FsError, create_directory, create_file, rename_entry};

#[test]
fn creates_a_folder_and_reports_its_entry() {
    let fixture = TempTree::new();
    let parent = fixture.root().to_string_lossy().into_owned();

    let entry = create_directory(&parent, "Reports").expect("create dir");

    assert!(entry.is_dir);
    assert_eq!(entry.name, "Reports");
    assert_eq!(entry.type_label, "Folder");
    assert!(fixture.root().join("Reports").is_dir());
}

#[test]
fn creates_an_empty_file_and_reports_its_entry() {
    let fixture = TempTree::new();
    let parent = fixture.root().to_string_lossy().into_owned();

    let entry = create_file(&parent, "notes.txt").expect("create file");

    assert!(!entry.is_dir);
    assert_eq!(entry.name, "notes.txt");
    assert_eq!(entry.size_bytes, Some(0));
    assert_eq!(entry.type_label, "TXT file");
    assert!(fixture.root().join("notes.txt").is_file());
}

#[test]
fn refuses_to_create_over_an_existing_item() {
    let fixture = TempTree::new();
    let parent = fixture.root().to_string_lossy().into_owned();
    fixture.dir("Taken");

    let error = create_directory(&parent, "Taken").expect_err("should conflict");
    assert!(matches!(error, FsError::AlreadyExists(_)));

    fixture.write("taken.txt", "x");
    let file_error = create_file(&parent, "taken.txt").expect_err("should conflict");
    assert!(matches!(file_error, FsError::AlreadyExists(_)));
}

#[test]
fn rejects_invalid_names() {
    let fixture = TempTree::new();
    let parent = fixture.root().to_string_lossy().into_owned();

    for invalid in ["", "  ", ".", "..", "a/b", "a\\b"] {
        let error = create_directory(&parent, invalid).expect_err("invalid name");
        assert!(matches!(error, FsError::InvalidName(_)), "name {invalid:?}");
    }
}

#[test]
fn renames_an_entry_in_place() {
    let fixture = TempTree::new();
    let original = fixture.root().join("old.txt");
    fs::write(&original, "data").expect("seed file");

    let entry = rename_entry(&original.to_string_lossy(), "new.txt").expect("rename");

    assert_eq!(entry.name, "new.txt");
    assert!(!original.exists());
    assert!(fixture.root().join("new.txt").is_file());
}

#[test]
fn renaming_to_the_same_name_is_a_noop() {
    let fixture = TempTree::new();
    let original = fixture.root().join("keep.txt");
    fs::write(&original, "data").expect("seed file");

    let entry = rename_entry(&original.to_string_lossy(), "keep.txt").expect("rename");
    assert_eq!(entry.name, "keep.txt");
    assert!(original.is_file());
}

#[test]
fn refuses_to_rename_over_an_existing_item() {
    let fixture = TempTree::new();
    let source = fixture.root().join("a.txt");
    fs::write(&source, "a").expect("seed a");
    fixture.write("b.txt", "b");

    let error = rename_entry(&source.to_string_lossy(), "b.txt").expect_err("conflict");
    assert!(matches!(error, FsError::AlreadyExists(_)));
}

#[test]
fn rejects_invalid_rename_targets() {
    let fixture = TempTree::new();
    let source = fixture.root().join("a.txt");
    fs::write(&source, "a").expect("seed a");

    let error = rename_entry(&source.to_string_lossy(), "nested/name").expect_err("invalid");
    assert!(matches!(error, FsError::InvalidName(_)));
}
