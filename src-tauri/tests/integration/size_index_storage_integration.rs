use std::fs;
use std::path::Path;

use axopane_lib::ipc::commands;
use axopane_lib::size::index::persist::{self, SegmentRef};
use axopane_lib::size::index::segment::SegmentPaths;
use axopane_lib::size::{FolderSizeIndexStorage, IndexState};

use crate::common::ipc_harness::as_state;
use crate::common::size_index::Harness;
use crate::common::wait::{WAIT_TIMEOUT, wait_until};

const INDEXED_FOLDERS: u64 = 6;
const INDEXED_FILES: u64 = 5;

fn storage(index: &Harness) -> FolderSizeIndexStorage {
    index
        .service()
        .folder_size_index_storage()
        .expect("index attached")
}

fn file_bytes(path: &Path) -> u64 {
    fs::metadata(path).map_or(0, |metadata| metadata.len())
}

fn segment_bytes(index: &Harness, segment: &SegmentRef) -> u64 {
    let paths = SegmentPaths::numbered(&index.cache_directory(), segment.sequence);
    file_bytes(&paths.tree) + file_bytes(&paths.names)
}

fn bytes_of_saved_index(index: &Harness) -> u64 {
    let segments = persist::load(&index.snapshot).map_or_else(Vec::new, |saved| saved.segments);
    let bytes_in_segments: u64 = segments
        .iter()
        .map(|segment| segment_bytes(index, segment))
        .sum();
    file_bytes(&index.snapshot) + bytes_in_segments
}

fn rebuild(index: &Harness) {
    assert_eq!(index.service().rebuild_folder_size_index(), Ok(()));
}

fn add_file_without_an_event(index: &Harness) {
    fs::write(index.path("a/unreported.txt"), b"quiet").unwrap();
}

fn rebuild_found_the_unreported_file(index: &Harness) -> bool {
    let found = storage(index).file_count == Some(INDEXED_FILES + 1);
    found && index.state() == IndexState::UpToDate
}

/// Names merged by the rebuild are only seen after it published `Indexing`,
/// so `UpToDate` afterwards means the rebuild finished.
fn wait_for_rebuild_to_find_the_unreported_file(index: &Harness) {
    wait_until(WAIT_TIMEOUT, "rebuild finished", || {
        rebuild_found_the_unreported_file(index)
    });
}

#[test]
fn storage_reports_the_cache_folder_its_bytes_and_every_indexed_item() {
    let mut index = Harness::new();
    index.start();
    index.wait_state(IndexState::UpToDate);

    let reported = storage(&index);

    assert_eq!(
        reported.directory,
        index.cache_directory().to_string_lossy()
    );
    assert!(bytes_of_saved_index(&index) > 0);
    assert_eq!(reported.size_bytes, bytes_of_saved_index(&index));
    assert_eq!(reported.folder_count, Some(INDEXED_FOLDERS));
    assert_eq!(reported.file_count, Some(INDEXED_FILES));
}

#[test]
fn storage_counts_no_files_until_the_first_scan_delivers_names() {
    let mut index = Harness::new();
    index.blocker.block(&index.path("a"));
    index.start();
    wait_until(WAIT_TIMEOUT, "the scan reaches a", || index.opened("a"));

    let reported = storage(&index);

    index.blocker.release(&index.path("a"));
    assert_eq!(reported.size_bytes, 0, "nothing saved yet");
    assert!(
        reported.folder_count < Some(INDEXED_FOLDERS),
        "the scan is not done"
    );
    assert_eq!(reported.file_count, None, "no names yet");
    index.wait_state(IndexState::UpToDate);
    assert_eq!(storage(&index).file_count, Some(INDEXED_FILES));
}

#[test]
fn storage_without_a_running_stream_reports_the_folder_but_no_counts() {
    let mut index = Harness::new();
    index.platform.fail_stream();
    index.start();
    wait_until(WAIT_TIMEOUT, "unavailable", || {
        index.state() == IndexState::Unavailable
    });

    let reported = storage(&index);

    assert_eq!(
        reported.directory,
        index.cache_directory().to_string_lossy()
    );
    assert_eq!(reported.size_bytes, 0);
    assert_eq!(reported.folder_count, None);
    assert_eq!(reported.file_count, None);
}

#[test]
fn rebuild_walks_the_whole_disk_again_and_finds_changes_no_event_reported() {
    let mut index = Harness::new();
    index.start();
    index.wait_state(IndexState::UpToDate);
    add_file_without_an_event(&index);
    index.statuses.lock().unwrap().clear();
    index.forget_opened_folders();

    rebuild(&index);

    wait_for_rebuild_to_find_the_unreported_file(&index);
    let states: Vec<IndexState> = index
        .statuses
        .lock()
        .unwrap()
        .iter()
        .map(|status| status.state)
        .collect();
    assert!(states.contains(&IndexState::Indexing), "{states:?}");
    assert!(index.opened(""));
}

#[test]
fn rebuild_without_a_running_stream_changes_nothing() {
    let mut index = Harness::new();
    index.platform.fail_stream();
    index.start();
    wait_until(WAIT_TIMEOUT, "unavailable", || {
        index.state() == IndexState::Unavailable
    });

    rebuild(&index);

    assert_eq!(index.state(), IndexState::Unavailable);
    assert_eq!(index.platform.stream_starts().len(), 1);
    assert!(!index.opened(""), "no walk starts");
}

#[test]
fn the_storage_and_rebuild_commands_reach_the_attached_index() {
    let mut index = Harness::new();
    index.start();
    index.wait_state(IndexState::UpToDate);

    let reported = commands::folder_size_index_storage(as_state(index.service()));
    assert_eq!(reported, Ok(storage(&index)));

    add_file_without_an_event(&index);
    assert_eq!(
        commands::rebuild_folder_size_index(as_state(index.service())),
        Ok(())
    );
    wait_for_rebuild_to_find_the_unreported_file(&index);
}
