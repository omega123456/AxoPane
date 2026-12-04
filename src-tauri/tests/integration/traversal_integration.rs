use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use axopane_lib::traversal::{
    TraversalError, TraversalOptions, is_real_directory, safe_destination, walk, walk_without_links,
};
use tempfile::tempdir;

fn walked_relative_paths(root: &Path) -> Vec<PathBuf> {
    walk(
        root,
        TraversalOptions::default(),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("walk")
    .map(|entry| {
        entry
            .expect("entry")
            .path
            .strip_prefix(root)
            .expect("relative")
            .to_path_buf()
    })
    .collect()
}

#[test]
fn serial_walk_includes_hidden_and_nested_files() {
    let fixture = tempdir().expect("fixture");
    let root = fixture.path();
    let hidden_file = Path::new(".visible-to-axopane");
    let nested_file = Path::new("nested").join("file.txt");
    fs::create_dir(root.join("nested")).expect("nested");
    fs::write(root.join(hidden_file), b"hidden").expect("hidden");
    fs::write(root.join(&nested_file), b"file").expect("file");

    let names = walked_relative_paths(root);

    assert!(names.iter().any(|path| path == hidden_file));
    assert!(names.contains(&nested_file));
}

#[cfg(unix)]
#[test]
fn serial_walk_lists_a_directory_link_without_following_it() {
    let fixture = tempdir().expect("fixture");
    let root = fixture.path();
    let cycle_link = Path::new("nested").join("cycle");
    fs::create_dir(root.join("nested")).expect("nested");
    std::os::unix::fs::symlink(root, root.join(&cycle_link)).expect("cycle link");

    let names = walked_relative_paths(root);

    assert!(names.contains(&cycle_link));
    let link_target_inside_cycle = cycle_link.join("nested");
    let followed_the_link = names
        .iter()
        .any(|path| path.starts_with(&link_target_inside_cycle));
    assert!(!followed_the_link);
}

#[test]
fn cancelled_walk_stops_deterministically() {
    let fixture = tempdir().expect("fixture");
    fs::write(fixture.path().join("file"), b"file").expect("file");
    let cancel = Arc::new(AtomicBool::new(true));
    let mut entries = walk(fixture.path(), TraversalOptions::default(), cancel).expect("walk");
    assert!(matches!(
        entries.next(),
        Some(Err(TraversalError::Cancelled))
    ));
}

#[test]
fn safe_destination_rejects_parent_and_existing_link_escapes() {
    let fixture = tempdir().expect("fixture");
    let root = fixture.path().join("destination");
    fs::create_dir(&root).expect("destination");
    assert!(matches!(
        safe_destination(&root, std::path::Path::new("../outside")),
        Err(TraversalError::DestinationEscape(_))
    ));
    assert!(matches!(
        safe_destination(&root, std::path::Path::new("nested/file")),
        Ok(path) if path == root.join("nested/file")
    ));

    #[cfg(unix)]
    {
        let outside = fixture.path().join("outside");
        fs::create_dir(&outside).expect("outside");
        std::os::unix::fs::symlink(&outside, root.join("linked")).expect("link");
        assert!(matches!(
            safe_destination(&root, std::path::Path::new("linked/file")),
            Err(TraversalError::DestinationEscape(_))
        ));
    }
}

#[test]
fn walk_without_links_serially_visits_the_tree_without_following_directory_links() {
    let fixture = tempdir().expect("fixture");
    let root = fixture.path();
    fs::create_dir(root.join("nested")).expect("nested");
    fs::write(root.join("nested/file.txt"), b"file").expect("file");

    let cancel = Arc::new(AtomicBool::new(false));
    let names = walk_without_links(root, &cancel)
        .expect("walk")
        .collect::<Result<Vec<_>, _>>()
        .expect("entries")
        .into_iter()
        .map(|entry| {
            entry
                .path
                .strip_prefix(root)
                .expect("relative")
                .to_path_buf()
        })
        .collect::<Vec<_>>();

    assert!(
        names
            .iter()
            .any(|path| path == std::path::Path::new("nested/file.txt"))
    );
}

#[test]
fn walk_without_links_honors_cancellation() {
    let fixture = tempdir().expect("fixture");
    fs::write(fixture.path().join("file"), b"file").expect("file");
    let cancel = Arc::new(AtomicBool::new(true));
    let mut entries = walk_without_links(fixture.path(), &cancel).expect("walk");
    assert!(matches!(
        entries.next(),
        Some(Err(TraversalError::Cancelled))
    ));
}

#[test]
fn missing_roots_map_to_a_path_aware_error() {
    let fixture = tempdir().expect("fixture");
    let missing = fixture.path().join("missing");
    assert!(
        matches!(walk(&missing, TraversalOptions::default(), Arc::new(AtomicBool::new(false))), Err(TraversalError::Io(path, _)) if path == missing)
    );
}

#[test]
fn real_directories_exclude_files_and_directory_links() {
    let fixture = tempdir().expect("fixture");
    let root = fixture.path();
    fs::create_dir(root.join("folder")).expect("folder");
    fs::write(root.join("file.txt"), b"file").expect("file");

    let folder = fs::symlink_metadata(root.join("folder")).expect("folder metadata");
    let file = fs::symlink_metadata(root.join("file.txt")).expect("file metadata");
    assert!(is_real_directory(&folder));
    assert!(!is_real_directory(&file));

    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(root.join("folder"), root.join("link")).expect("link");
        let link = fs::symlink_metadata(root.join("link")).expect("link metadata");
        assert!(!is_real_directory(&link));
    }
}
