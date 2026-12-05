use std::fs;

use crate::common::fs_fixtures::TempTree;
use axopane_lib::fs::{FsError, create_directory, create_file, rename_entry};

#[test]
fn create_operations_trim_user_supplied_names_before_writing() {
    let fixture = TempTree::new();
    let parent = fixture.root().to_string_lossy().into_owned();

    let created_folder = create_directory(&parent, "  Trimmed Folder  ").expect("create dir");
    let file = create_file(&parent, "  trimmed.txt  ").expect("create file");

    assert_eq!(created_folder.name, "Trimmed Folder");
    assert_eq!(file.name, "trimmed.txt");
    assert!(fixture.root().join("Trimmed Folder").is_dir());
    assert!(fixture.root().join("trimmed.txt").is_file());
}

#[test]
fn rename_entry_rejects_root_paths_without_a_renameable_file_name() {
    let root = if cfg!(windows) { "C:\\" } else { "/" };

    let error = rename_entry(root, "renamed").expect_err("root rename should fail");

    assert!(matches!(error, FsError::InvalidFileName(_)));
}

#[test]
fn rename_entry_trims_the_new_name_before_moving() {
    let fixture = TempTree::new();
    let original = fixture.root().join("before.txt");
    fs::write(&original, "data").expect("seed file");

    let entry = rename_entry(&original.to_string_lossy(), "  after.txt  ").expect("rename");

    assert_eq!(entry.name, "after.txt");
    assert!(!original.exists());
    assert!(fixture.root().join("after.txt").is_file());
}
