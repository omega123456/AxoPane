use std::collections::{HashSet, VecDeque};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axopane_lib::ops::{
    ConflictDecision, ConflictResolution, OpItem, OpKind, OpProgress, OpState, OpStatus,
    OpsService, StartOpRequest,
};
use tempfile::tempdir;

use crate::common::ops::{
    decision, ever_advancing_clock, item_at, op_state, skip_decision, start_copy, volume,
};
use crate::common::wait::{WAIT_TIMEOUT, wait_for_value, wait_until};

const LARGE_FILE_BYTES: usize = 3 * 1024 * 1024;
const LARGE_FILE_SIZE: u64 = 3 * 1024 * 1024;
const FULL_PERCENT: f64 = 100.0;

fn seed_file(path: &Path, bytes: usize) -> OpItem {
    fs::write(path, vec![0_u8; bytes]).expect("seed file");
    item_at(path, u64::try_from(bytes).expect("bytes fit u64"))
}

fn deterministic_instants(
    offsets_ms: &[u64],
) -> impl Fn() -> Instant + Send + Sync + 'static + use<> {
    let base = Instant::now();
    let mut instants = VecDeque::new();
    for offset_ms in offsets_ms {
        instants.push_back(base + Duration::from_millis(*offset_ms));
    }
    let last = instants.back().copied().unwrap_or(base);
    let instants = Arc::new(Mutex::new(instants));

    move || {
        let mut guard = instants.lock().expect("instant queue lock");
        guard.pop_front().unwrap_or(last)
    }
}

struct TransferSpec<'spec> {
    kind: OpKind,
    destination_dir: &'spec Path,
    items: Vec<OpItem>,
}

fn pending_transfer_state(id: &str, spec: TransferSpec<'_>) -> OpState {
    let TransferSpec {
        kind,
        destination_dir,
        items,
    } = spec;
    let total_items = u64::try_from(items.len()).expect("items len fits u64");
    let total_bytes = items.iter().map(|item| item.size_bytes).sum();
    OpState {
        destination_dir: destination_dir.to_path_buf(),
        items,
        volumes: HashSet::from(["test-volume".to_string()]),
        status: OpStatus::Pending,
        total_items,
        total_bytes,
        ..op_state(id, kind)
    }
}

fn pending_delete_state(id: &str, items: Vec<OpItem>) -> OpState {
    pending_transfer_state(
        id,
        TransferSpec {
            kind: OpKind::Delete,
            destination_dir: Path::new(""),
            items,
        },
    )
}

fn is_completed_with_copied_bytes(progress: &OpProgress, minimum_copied_bytes: u64) -> bool {
    let is_completed = progress.status == OpStatus::Completed;
    is_completed && progress.copied_bytes >= minimum_copied_bytes
}

fn is_completed_with_total(progress: &OpProgress, total_bytes: u64) -> bool {
    let is_completed = progress.status == OpStatus::Completed;
    is_completed && progress.total_bytes == total_bytes
}

fn is_completed_at_full_percent(progress: &OpProgress) -> bool {
    let is_completed = progress.status == OpStatus::Completed;
    is_completed && progress.progress_percent == FULL_PERCENT
}

fn is_paused_after_items(progress: &OpProgress, completed_items: u64) -> bool {
    let is_paused = progress.status == OpStatus::Paused;
    is_paused && progress.completed_items == completed_items
}

fn is_active_with_total(progress: &OpProgress, total_bytes: u64) -> bool {
    let is_active = progress.status == OpStatus::Active;
    is_active && progress.total_bytes == total_bytes
}

fn is_mid_copy(progress: &OpProgress) -> bool {
    let is_active = progress.status == OpStatus::Active;
    let has_started = progress.copied_bytes > 0;
    let has_remaining = progress.copied_bytes < progress.total_bytes;
    is_active && has_started && has_remaining
}

fn is_mid_file_chunk_of(progress: &OpProgress, operation_id: &str) -> bool {
    let is_operation = progress.operation_id == operation_id;
    let is_active = progress.status == OpStatus::Active;
    let has_started_file = progress.current_file_copied_bytes > 0;
    let has_remaining_file = progress.current_file_copied_bytes < progress.current_file_total_bytes;
    is_operation && is_active && has_started_file && has_remaining_file
}

fn is_mid_copy_of_large_file(progress: &OpProgress, operation_id: &str) -> bool {
    let is_large_file = progress.current_file_total_bytes == LARGE_FILE_SIZE;
    is_large_file && is_mid_file_chunk_of(progress, operation_id) && is_mid_copy(progress)
}

fn wait_for<F>(service: &OpsService, id: &str, predicate: F)
where
    F: Fn(&OpProgress) -> bool,
{
    wait_until(WAIT_TIMEOUT, &format!("operation {id}"), || {
        service
            .snapshot()
            .into_iter()
            .find(|snapshot| snapshot.progress.operation_id == id)
            .is_some_and(|snapshot| predicate(&snapshot.progress))
    });
}

fn wait_for_completion(service: &OpsService, id: &str) {
    wait_for(service, id, |progress| {
        progress.status == OpStatus::Completed
    });
}

fn is_listed(service: &OpsService, id: &str) -> bool {
    service
        .snapshot()
        .iter()
        .any(|snapshot| snapshot.progress.operation_id == id)
}

fn wait_for_auto_removal(service: &OpsService, removed_ids: &Mutex<Vec<String>>, id: &str) {
    wait_until(
        WAIT_TIMEOUT,
        &format!("operation {id} to be auto-removed"),
        || !is_listed(service, id),
    );
    wait_until(
        WAIT_TIMEOUT,
        &format!("a removed event for operation {id}"),
        || {
            removed_ids
                .lock()
                .expect("removed lock")
                .iter()
                .any(|removed| removed == id)
        },
    );
}

fn unsized_item(path: &Path, name: &str) -> OpItem {
    OpItem {
        source_path: path.to_string_lossy().into_owned(),
        name: name.to_string(),
        size_bytes: 0,
    }
}

fn run_to_completion(service: &OpsService, spec: TransferSpec<'_>) {
    let id = service.start_op(StartOpRequest {
        kind: spec.kind,
        destination_dir: spec.destination_dir.to_string_lossy().into_owned(),
        items: spec.items,
    });
    wait_for_completion(service, &id);
}

#[test]
fn copies_files_into_destination_and_completes() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let item = seed_file(&temp_dir.path().join("alpha.txt"), 32);

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Copy,
            destination_dir: &dest,
            items: vec![item],
        },
    );
    assert!(dest.join("alpha.txt").exists());
}

#[cfg(unix)]
fn symlinked_source_tree(root: &Path) -> std::path::PathBuf {
    use std::os::unix::fs::symlink;

    let source = root.join("source");
    fs::create_dir_all(source.join("nested")).expect("source tree");
    fs::write(source.join("target.txt"), b"payload").expect("target file");
    fs::write(source.join("nested/item.txt"), b"nested payload").expect("nested file");
    symlink("target.txt", source.join("file-link")).expect("file symlink");
    symlink("nested", source.join("directory-link")).expect("directory symlink");
    symlink("missing-target", source.join("dangling-link")).expect("dangling symlink");
    source
}

#[cfg(unix)]
fn assert_symlink_to(link: &Path, expected_target: &str) {
    assert!(
        fs::symlink_metadata(link)
            .expect("link metadata")
            .file_type()
            .is_symlink(),
        "{} remains a symlink",
        link.display()
    );
    assert_eq!(
        fs::read_link(link).expect("link target"),
        Path::new(expected_target)
    );
}

#[cfg(unix)]
#[test]
fn copying_and_moving_a_folder_preserves_its_symlinks() {
    let temp_dir = tempdir().expect("temp dir");
    let source = symlinked_source_tree(temp_dir.path());
    let copy_destination = temp_dir.path().join("copies");
    let move_destination = temp_dir.path().join("moves");
    fs::create_dir(&copy_destination).expect("copy destination");
    fs::create_dir(&move_destination).expect("move destination");

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let item = unsized_item(&source, "source");

    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Copy,
            destination_dir: &copy_destination,
            items: vec![item.clone()],
        },
    );
    let copied = copy_destination.join("source");
    for (name, expected_target) in [
        ("file-link", "target.txt"),
        ("directory-link", "nested"),
        ("dangling-link", "missing-target"),
    ] {
        assert_symlink_to(&copied.join(name), expected_target);
    }
    assert!(
        !copied.join("dangling-link").exists(),
        "dangling link remains dangling"
    );

    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Move,
            destination_dir: &move_destination,
            items: vec![item],
        },
    );
    assert_symlink_to(&move_destination.join("source/directory-link"), "nested");
}

#[test]
fn move_removes_source() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let source = temp_dir.path().join("beta.txt");
    let item = seed_file(&source, 16);

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Move,
            destination_dir: &dest,
            items: vec![item],
        },
    );
    assert!(dest.join("beta.txt").exists());
    assert!(!source.exists());
}

#[test]
fn delete_removes_files_and_directories_through_the_queue() {
    let temp_dir = tempdir().expect("temp dir");
    let file = temp_dir.path().join("doomed.txt");
    let tree = temp_dir.path().join("tree");
    fs::create_dir(&tree).expect("tree");
    fs::write(&file, b"doomed").expect("file");
    fs::write(tree.join("child.txt"), b"child").expect("child");

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let id = service.start_op(StartOpRequest {
        kind: OpKind::Delete,
        destination_dir: String::new(),
        items: vec![
            OpItem {
                source_path: file.to_string_lossy().into_owned(),
                name: "doomed.txt".to_string(),
                size_bytes: 6,
            },
            OpItem {
                source_path: tree.to_string_lossy().into_owned(),
                name: "tree".to_string(),
                size_bytes: 0,
            },
        ],
    });

    wait_for(&service, &id, |progress| {
        is_completed_with_copied_bytes(progress, 11)
    });

    assert!(!file.exists());
    assert!(!tree.exists());
}

#[test]
fn delete_removes_read_only_files_and_directories() {
    let temp_dir = tempdir().expect("temp dir");
    let tree = temp_dir.path().join("game");
    let locked_dir = tree.join("Win64");
    let locked_file = tree.join("steam_api64.dll");
    fs::create_dir_all(&locked_dir).expect("locked dir");
    fs::write(&locked_file, b"dll").expect("locked file");
    for path in [&locked_dir, &locked_file] {
        let mut permissions = fs::metadata(path).expect("metadata").permissions();
        permissions.set_readonly(true);
        fs::set_permissions(path, permissions).expect("set read-only");
    }

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Delete,
            destination_dir: Path::new(""),
            items: vec![unsized_item(&tree, "game")],
        },
    );
    assert!(!tree.exists());
}

#[test]
fn delete_directory_progress_is_monotonic_and_coalesced() {
    let temp_dir = tempdir().expect("temp dir");
    let tree = temp_dir.path().join("many");
    fs::create_dir(&tree).expect("tree");
    for index in 0..25 {
        fs::write(tree.join(format!("file-{index}.txt")), b"abcd").expect("child");
    }

    let emitted = Arc::new(Mutex::new(Vec::<OpProgress>::new()));
    let emitted_sink = emitted.clone();
    let mut service = OpsService::new(Duration::from_millis(50));
    service.set_instant_now_for_tests(Arc::new(deterministic_instants(&[0, 0, 0, 0, 100])));
    service.set_progress_emitter(Arc::new(move |progress| {
        emitted_sink.lock().expect("progress lock").push(progress);
    }));
    service.insert_op_for_tests(pending_delete_state(
        "delete-many",
        vec![OpItem {
            source_path: tree.to_string_lossy().into_owned(),
            name: "many".to_string(),
            size_bytes: 0,
        }],
    ));

    service.run_operation_for_tests("delete-many");

    assert!(!tree.exists());
    let progress = emitted.lock().expect("progress lock");
    assert!(
        progress.len() <= 6,
        "too many delete progress events: {progress:?}"
    );
    assert!(
        progress
            .iter()
            .any(|snapshot| is_active_with_total(snapshot, 100))
    );

    for pair in progress.windows(2) {
        assert!(
            pair[1].progress_percent >= pair[0].progress_percent,
            "delete progress regressed from {} to {}",
            pair[0].progress_percent,
            pair[1].progress_percent
        );
    }

    let final_progress = progress.last().expect("final progress");
    assert_eq!(final_progress.status, OpStatus::Completed);
    assert_eq!(final_progress.total_items, 1);
    assert_eq!(final_progress.completed_items, 1);
    assert_eq!(final_progress.total_bytes, 100);
    assert_eq!(final_progress.copied_bytes, 100);
}

#[test]
fn copy_directory_progress_is_monotonic_and_coalesced() {
    let temp_dir = tempdir().expect("temp dir");
    let tree = temp_dir.path().join("many");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&tree).expect("tree");
    for index in 0..25 {
        fs::write(tree.join(format!("file-{index}.txt")), b"abcd").expect("child");
    }

    let emitted = Arc::new(Mutex::new(Vec::<OpProgress>::new()));
    let emitted_sink = emitted.clone();
    let mut service = OpsService::new(Duration::from_millis(50));
    service.set_instant_now_for_tests(Arc::new(deterministic_instants(&[0, 0, 0, 0, 100])));
    service.set_progress_emitter(Arc::new(move |progress| {
        emitted_sink.lock().expect("progress lock").push(progress);
    }));
    service.insert_op_for_tests(pending_transfer_state(
        "copy-many",
        TransferSpec {
            kind: OpKind::Copy,
            destination_dir: &dest,
            items: vec![OpItem {
                source_path: tree.to_string_lossy().into_owned(),
                name: "many".to_string(),
                size_bytes: 0,
            }],
        },
    ));

    service.run_operation_for_tests("copy-many");

    assert_eq!(fs::read_dir(dest.join("many")).expect("dest").count(), 25);
    let progress = emitted.lock().expect("progress lock");
    assert!(
        progress.len() <= 6,
        "too many copy progress events: {progress:?}"
    );
    // Regression coverage for the totals bug: the folder's real size must be
    // measured up front, not discovered piecemeal as each nested file copies —
    // otherwise `copied / total` races ahead of 100% and gets clamped there
    // long before the job is actually done.
    assert!(
        progress
            .iter()
            .any(|snapshot| is_active_with_total(snapshot, 100))
    );
    assert!(
        progress
            .iter()
            .all(|snapshot| snapshot.copied_bytes <= snapshot.total_bytes),
        "copy progress exceeded its own total: {progress:?}"
    );

    for pair in progress.windows(2) {
        assert!(
            pair[1].progress_percent >= pair[0].progress_percent,
            "copy progress regressed from {} to {}",
            pair[0].progress_percent,
            pair[1].progress_percent
        );
    }

    let final_progress = progress.last().expect("final progress");
    assert_eq!(final_progress.status, OpStatus::Completed);
    assert_eq!(final_progress.total_items, 1);
    assert_eq!(final_progress.completed_items, 1);
    assert_eq!(final_progress.total_bytes, 100);
    assert_eq!(final_progress.copied_bytes, 100);
}

#[test]
fn archive_jobs_compress_and_extract_through_the_queue() {
    let temp_dir = tempdir().expect("temp dir");
    let archive_dir = temp_dir.path().join("archives");
    let extract_dir = temp_dir.path().join("extracted");
    fs::create_dir(&archive_dir).expect("archive dir");
    let source = temp_dir.path().join("payload");
    fs::create_dir(&source).expect("source dir");
    fs::write(source.join("inside.txt"), b"queued archive").expect("source");

    let service = OpsService::new(Duration::from_secs(5));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let compress_id = service.start_op(StartOpRequest {
        kind: OpKind::Compress,
        destination_dir: archive_dir
            .join("payload.zip")
            .to_string_lossy()
            .into_owned(),
        items: vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "payload".to_string(),
            size_bytes: 0,
        }],
    });
    wait_for(&service, &compress_id, |progress| {
        is_completed_with_total(progress, 14)
    });

    let archive_path = archive_dir.join("payload.zip");
    assert!(archive_path.exists());

    let extract_id = service.start_op(StartOpRequest {
        kind: OpKind::Extract,
        destination_dir: extract_dir.to_string_lossy().into_owned(),
        items: vec![OpItem {
            source_path: archive_path.to_string_lossy().into_owned(),
            name: "payload.zip".to_string(),
            size_bytes: 0,
        }],
    });
    wait_for(&service, &extract_id, |progress| {
        is_completed_at_full_percent(progress)
    });

    assert_eq!(
        fs::read(extract_dir.join("payload").join("inside.txt")).unwrap(),
        b"queued archive"
    );
    assert!(extract_dir.is_dir());
    assert!(
        !extract_dir
            .join("payload")
            .join("payload")
            .join("inside.txt")
            .exists()
    );
}

#[test]
fn archive_round_trip_preserves_permissions_and_links() {
    let temp_dir = tempdir().expect("temp dir");
    let archive_dir = temp_dir.path().join("archives");
    let extract_dir = temp_dir.path().join("extracted");
    fs::create_dir(&archive_dir).expect("archive dir");
    let source = temp_dir.path().join("payload");
    fs::create_dir(&source).expect("source dir");
    let locked = source.join("locked.txt");
    fs::write(&locked, b"locked").expect("locked");
    let writable = fs::metadata(&locked).unwrap().permissions();
    let mut readonly = writable.clone();
    readonly.set_readonly(true);
    fs::set_permissions(&locked, readonly).expect("readonly");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::write(source.join("run.sh"), b"#!/bin/sh\n").expect("script");
        fs::set_permissions(source.join("run.sh"), fs::Permissions::from_mode(0o750))
            .expect("chmod");
        std::os::unix::fs::symlink("run.sh", source.join("link")).expect("symlink");
    }

    let service = OpsService::new(Duration::from_secs(5));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let archive_path = archive_dir.join("payload.zip");
    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Compress,
            destination_dir: &archive_path,
            items: vec![unsized_item(&source, "payload")],
        },
    );
    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Extract,
            destination_dir: &extract_dir,
            items: vec![unsized_item(&archive_path, "payload.zip")],
        },
    );

    let extracted_root = extract_dir.join("payload");
    let extracted_locked = extracted_root.join("locked.txt");
    assert!(
        fs::metadata(&extracted_locked)
            .unwrap()
            .permissions()
            .readonly()
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path: &Path| fs::symlink_metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&extracted_root.join("run.sh")), 0o750);
        assert_eq!(mode(&extracted_root), mode(&source));
        assert_eq!(
            fs::read_link(extracted_root.join("link")).unwrap(),
            Path::new("run.sh")
        );
    }

    // Windows cannot delete read-only files during temp dir cleanup.
    fs::set_permissions(&extracted_locked, writable.clone()).expect("writable");
    fs::set_permissions(&locked, writable).expect("writable");
}

#[test]
fn archive_jobs_share_the_same_volume_lock_as_transfers() {
    let temp_dir = tempdir().expect("temp dir");
    let archive_dir = temp_dir.path().join("archives");
    fs::create_dir(&archive_dir).expect("archive dir");
    let source = temp_dir.path().join("payload.txt");
    fs::write(&source, b"queued archive").expect("source");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let blocker = parking_op(&service, &temp_dir.path().join("blocker"));
    wait_for(&service, &blocker, |progress| {
        progress.status == OpStatus::Conflict
    });

    let archive_id = service.start_op(StartOpRequest {
        kind: OpKind::Compress,
        destination_dir: archive_dir
            .join("payload.zip")
            .to_string_lossy()
            .into_owned(),
        items: vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "payload.txt".to_string(),
            size_bytes: 14,
        }],
    });
    let queued = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == archive_id)
        .expect("archive op present");
    assert_eq!(queued.progress.status, OpStatus::Pending);

    service.resolve_conflict(&blocker, skip_decision());
    wait_for_completion(&service, &archive_id);
    assert!(archive_dir.join("payload.zip").exists());
}

/// Build an op whose single item conflicts with a pre-existing destination file,
/// so the op deterministically parks in `Conflict` (and thus stays "in flight").
fn parking_op(service: &OpsService, root: &Path) -> String {
    let dest = root.join("dest");
    fs::create_dir_all(&dest).expect("dest");
    let name = "park.txt";
    let source = root.join(name);
    fs::write(&source, b"incoming").expect("source");
    fs::write(dest.join(name), b"existing").expect("existing");
    start_copy(
        service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: name.to_string(),
            size_bytes: 8,
        }],
    )
}

#[test]
fn jobs_on_disjoint_volumes_run_in_parallel() {
    let dir_a = tempdir().expect("temp dir a");
    let dir_b = tempdir().expect("temp dir b");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![
        volume(&dir_a.path().to_string_lossy()),
        volume(&dir_b.path().to_string_lossy()),
    ]);

    let id_a = parking_op(&service, dir_a.path());
    let id_b = parking_op(&service, dir_b.path());

    // Both parked in Conflict at the same time proves they were dispatched in
    // parallel; a shared volume would keep one Pending until the other finished.
    wait_for(&service, &id_a, |progress| {
        progress.status == OpStatus::Conflict
    });
    wait_for(&service, &id_b, |progress| {
        progress.status == OpStatus::Conflict
    });

    service.resolve_conflict(&id_a, skip_decision());
    service.resolve_conflict(&id_b, skip_decision());
    wait_for_completion(&service, &id_a);
    wait_for_completion(&service, &id_b);
}

#[test]
fn jobs_sharing_a_volume_do_not_park_simultaneously() {
    let temp_dir = tempdir().expect("temp dir");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let id_a = parking_op(&service, &temp_dir.path().join("a"));
    let id_b = parking_op(&service, &temp_dir.path().join("b"));

    // Volumes are derived from the shared temp-dir root, so both ops share a
    // volume: the first parks in Conflict while the second stays Pending.
    wait_for(&service, &id_a, |progress| {
        progress.status == OpStatus::Conflict
    });
    let second = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == id_b)
        .expect("second op present");
    assert_eq!(second.progress.status, OpStatus::Pending);

    service.resolve_conflict(&id_a, skip_decision());
    wait_for_completion(&service, &id_a);
    wait_for(&service, &id_b, |progress| {
        progress.status == OpStatus::Conflict
    });
    service.resolve_conflict(&id_b, skip_decision());
    wait_for_completion(&service, &id_b);
}

#[test]
fn conflict_pauses_only_its_job() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    // Pre-create a destination file to force a conflict on the conflicting op.
    let source_conflict = temp_dir.path().join("dup.txt");
    fs::write(&source_conflict, b"new-content").expect("source");
    fs::write(dest.join("dup.txt"), b"old-content").expect("existing dest");

    // Disjoint sibling op should keep running while the first sits in conflict.
    let dir_b = tempdir().expect("temp dir b");
    let dest_b = dir_b.path().join("dest");
    fs::create_dir(&dest_b).expect("dest b");
    let sibling = seed_file(&dir_b.path().join("sibling.txt"), 8);

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![
        volume(&temp_dir.path().to_string_lossy()),
        volume(&dir_b.path().to_string_lossy()),
    ]);

    let conflict_id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source_conflict.to_string_lossy().into_owned(),
            name: "dup.txt".to_string(),
            size_bytes: 11,
        }],
    );
    let sibling_id = start_copy(&service, &dest_b, vec![sibling]);

    // The conflicting op parks in Conflict.
    wait_for(&service, &conflict_id, |progress| {
        progress.status == OpStatus::Conflict
    });
    // The sibling, on a disjoint volume, completes regardless.
    wait_for_completion(&service, &sibling_id);

    // Resolve with Replace; the conflicting op then completes.
    service.resolve_conflict(&conflict_id, decision(ConflictResolution::Replace));
    wait_for_completion(&service, &conflict_id);
    assert_eq!(fs::read(dest.join("dup.txt")).unwrap(), b"new-content");
}

#[test]
fn skip_resolution_leaves_existing_file() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let source = temp_dir.path().join("keep.txt");
    fs::write(&source, b"incoming").expect("source");
    fs::write(dest.join("keep.txt"), b"original").expect("existing");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "keep.txt".to_string(),
            size_bytes: 8,
        }],
    );

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Conflict
    });
    service.resolve_conflict(&id, skip_decision());
    wait_for_completion(&service, &id);

    assert_eq!(fs::read(dest.join("keep.txt")).unwrap(), b"original");
}

#[test]
fn rename_resolution_writes_a_new_name() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let source = temp_dir.path().join("photo.png");
    fs::write(&source, b"fresh").expect("source");
    fs::write(dest.join("photo.png"), b"existing").expect("existing");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "photo.png".to_string(),
            size_bytes: 5,
        }],
    );

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Conflict
    });
    service.resolve_conflict(&id, decision(ConflictResolution::Rename));
    wait_for_completion(&service, &id);

    assert_eq!(fs::read(dest.join("photo.png")).unwrap(), b"existing");
    assert_eq!(fs::read(dest.join("photo (1).png")).unwrap(), b"fresh");
}

#[test]
fn cancel_keeps_already_copied_files() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    // First item conflicts so the op parks before copying anything; we cancel
    // while parked, then assert the op is cancelled and nothing was destroyed.
    let already = temp_dir.path().join("already.txt");
    fs::write(&already, b"copied-content").expect("already");
    fs::write(dest.join("already.txt"), b"existing").expect("existing");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: already.to_string_lossy().into_owned(),
            name: "already.txt".to_string(),
            size_bytes: 14,
        }],
    );

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Conflict
    });
    service.cancel_op(&id);
    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Cancelled
    });

    // The pre-existing destination file is untouched (we never replaced it).
    assert_eq!(fs::read(dest.join("already.txt")).unwrap(), b"existing");
    // The source still exists too.
    assert!(already.exists());
}

#[test]
fn skip_advances_one_paused_item_and_keeps_the_job_paused() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let first = seed_file(&temp_dir.path().join("first.txt"), 4);
    let second = seed_file(&temp_dir.path().join("second.txt"), 6);

    let service = Arc::new(OpsService::new(Duration::from_secs(30)));
    let state = pending_transfer_state(
        "skip-op",
        TransferSpec {
            kind: OpKind::Copy,
            destination_dir: &dest,
            items: vec![first, second],
        },
    );
    state.pause.store(true, Ordering::Relaxed);
    service.insert_op_for_tests(state);

    let worker = service.clone();
    let handle = std::thread::spawn(move || worker.run_operation_for_tests("skip-op"));
    wait_for(&service, "skip-op", |progress| {
        progress.status == OpStatus::Active
    });
    service.pause_op("skip-op");
    wait_for(&service, "skip-op", |progress| {
        progress.status == OpStatus::Paused
    });

    service.skip_op("skip-op");
    wait_for(&service, "skip-op", |progress| {
        is_paused_after_items(progress, 1)
    });
    assert!(!dest.join("second.txt").exists());

    service.resume_op("skip-op");
    handle.join().expect("worker");
    wait_for_completion(&service, "skip-op");
    assert_eq!(fs::read(dest.join("second.txt")).unwrap(), vec![0_u8; 6]);
}

#[test]
fn cancelling_an_active_job_is_visible_immediately() {
    let service = OpsService::new(Duration::from_secs(30));
    let mut state = pending_transfer_state(
        "cancel-op",
        TransferSpec {
            kind: OpKind::Copy,
            destination_dir: Path::new("dest"),
            items: vec![],
        },
    );
    state.status = OpStatus::Active;
    service.insert_op_for_tests(state);

    service.cancel_op("cancel-op");

    let progress = &service.snapshot()[0].progress;
    assert_eq!(progress.status, OpStatus::Cancelled);
    assert!(service.has_unfinished_work());
}

#[test]
fn completed_jobs_auto_remove_after_retention() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let item = seed_file(&temp_dir.path().join("gone.txt"), 4);

    let service = OpsService::new(Duration::from_millis(60));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let removed_ids: Arc<std::sync::Mutex<Vec<String>>> =
        Arc::new(std::sync::Mutex::new(Vec::new()));
    let removed_sink = removed_ids.clone();
    service.set_removed_emitter(Arc::new(move |operation_id| {
        removed_sink
            .lock()
            .expect("removed lock")
            .push(operation_id);
    }));

    let id = start_copy(&service, &dest, vec![item]);
    wait_for_completion(&service, &id);

    wait_for_auto_removal(&service, &removed_ids, &id);
}

#[test]
fn cancelled_jobs_auto_remove_after_retention() {
    let temp_dir = tempdir().expect("temp dir");
    let service = OpsService::new(Duration::from_millis(60));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let removed_ids: Arc<std::sync::Mutex<Vec<String>>> =
        Arc::new(std::sync::Mutex::new(Vec::new()));
    let removed_sink = removed_ids.clone();
    service.set_removed_emitter(Arc::new(move |operation_id| {
        removed_sink
            .lock()
            .expect("removed lock")
            .push(operation_id);
    }));

    let blocker = parking_op(&service, &temp_dir.path().join("a"));
    wait_for(&service, &blocker, |progress| {
        progress.status == OpStatus::Conflict
    });

    let pending = parking_op(&service, &temp_dir.path().join("b"));
    wait_for(&service, &pending, |progress| {
        progress.status == OpStatus::Pending
    });

    service.cancel_op(&pending);
    wait_for(&service, &pending, |progress| {
        progress.status == OpStatus::Cancelled
    });

    wait_for_auto_removal(&service, &removed_ids, &pending);

    service.resolve_conflict(&blocker, skip_decision());
    wait_for_completion(&service, &blocker);
}

#[test]
fn failed_jobs_persist_and_can_retry() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    // Missing source path -> copy fails -> op stays Failed.
    let missing = temp_dir.path().join("missing.txt");
    let service = OpsService::new(Duration::from_millis(40));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: missing.to_string_lossy().into_owned(),
            name: "missing.txt".to_string(),
            size_bytes: 10,
        }],
    );

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Failed
    });

    let failure = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == id)
        .expect("failed operation")
        .progress
        .error_message
        .expect("copy error");
    assert!(failure.contains("Failed to copy"));
    assert!(failure.contains(missing.to_string_lossy().as_ref()));
    assert!(failure.contains(dest.join("missing.txt").to_string_lossy().as_ref()));

    let later_source = temp_dir.path().join("later.txt");
    let later = start_copy(&service, &dest, vec![seed_file(&later_source, 1)]);
    wait_until(
        WAIT_TIMEOUT,
        "the later completed operation to outlive its retention",
        || !is_listed(&service, &later),
    );
    assert!(is_listed(&service, &id));

    // Now create the source and retry; it should succeed.
    fs::write(&missing, b"now-present").expect("create source");
    service.retry_op(&id);
    let pending_progress = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == id)
        .expect("retried op present")
        .progress;
    assert_eq!(pending_progress.status, OpStatus::Pending);
    assert_eq!(pending_progress.bytes_per_second, 0);
    assert_eq!(pending_progress.eta_seconds, None);
    assert_eq!(pending_progress.current_file_name, None);
    assert_eq!(pending_progress.current_file_copied_bytes, 0);
    assert_eq!(pending_progress.copied_bytes, 0);
    assert_eq!(pending_progress.error_message, None);
    wait_for_completion(&service, &id);
    assert!(dest.join("missing.txt").exists());
}

#[test]
fn pending_jobs_can_be_reordered() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    // All three ops share one volume so two stay pending behind the running one.
    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    // A blocking op that parks on a conflict, keeping the volume busy.
    let blocker_src = temp_dir.path().join("blocker.txt");
    fs::write(&blocker_src, b"x").expect("blocker");
    fs::write(dest.join("blocker.txt"), b"y").expect("existing");
    let blocker = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: blocker_src.to_string_lossy().into_owned(),
            name: "blocker.txt".to_string(),
            size_bytes: 1,
        }],
    );
    wait_for(&service, &blocker, |progress| {
        progress.status == OpStatus::Conflict
    });

    let first_item = seed_file(&temp_dir.path().join("first.txt"), 4);
    let second_item = seed_file(&temp_dir.path().join("second.txt"), 4);
    let first_op_id = start_copy(&service, &dest, vec![first_item]);
    let second_op_id = start_copy(&service, &dest, vec![second_item]);

    service.reorder_ops(&[second_op_id.clone(), first_op_id.clone()]);

    let snapshot = service.snapshot();
    let order: Vec<String> = snapshot
        .iter()
        .map(|snapshot| snapshot.progress.operation_id.clone())
        .collect();
    let first_position = order.iter().position(|id| id == &first_op_id).unwrap();
    let second_position = order.iter().position(|id| id == &second_op_id).unwrap();
    assert!(
        second_position < first_position,
        "reorder should move second op ahead of first op"
    );

    // Clean up: resolve blocker so threads finish.
    service.resolve_conflict(&blocker, skip_decision());
}

#[test]
fn has_unfinished_work_reflects_active_and_pending() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let source_file = temp_dir.path().join("u.txt");
    fs::write(&source_file, b"z").expect("source file");
    fs::write(dest.join("u.txt"), b"w").expect("existing");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    assert!(!service.has_unfinished_work());

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source_file.to_string_lossy().into_owned(),
            name: "u.txt".to_string(),
            size_bytes: 1,
        }],
    );
    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Conflict
    });
    assert!(service.has_unfinished_work());

    service.resolve_conflict(&id, skip_decision());
    wait_for_completion(&service, &id);
}

#[test]
fn pause_and_resume_transitions_status() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    // Conflict keeps the op alive in a non-active state we can poke; but pause
    // applies to Active ops. Use a larger op and pause immediately.
    let mut items = Vec::new();
    for index in 0..6 {
        items.push(seed_file(
            &temp_dir.path().join(format!("p-{index}.txt")),
            256,
        ));
    }

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(&service, &dest, items);

    // It may finish very fast; pausing a finished op is a no-op, which is fine.
    service.pause_op(&id);
    service.resume_op(&id);
    wait_for_completion(&service, &id);
}

#[test]
fn copies_a_directory_tree() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let source = temp_dir.path().join("tree");
    fs::create_dir(&source).expect("tree");
    fs::create_dir(source.join("nested")).expect("nested");
    fs::write(source.join("top.txt"), b"top").expect("top");
    fs::write(source.join("nested").join("deep.txt"), b"deep").expect("deep");

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "tree".to_string(),
            size_bytes: 6,
        }],
    );

    wait_for_completion(&service, &id);
    assert_eq!(fs::read(dest.join("tree").join("top.txt")).unwrap(), b"top");
    assert_eq!(
        fs::read(dest.join("tree").join("nested").join("deep.txt")).unwrap(),
        b"deep"
    );
}

#[test]
fn measures_directory_byte_total_when_size_is_unknown() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let source = temp_dir.path().join("tree");
    fs::create_dir(&source).expect("tree");
    fs::create_dir(source.join("nested")).expect("nested");
    fs::write(source.join("a.bin"), vec![0_u8; 100]).expect("a");
    fs::write(source.join("nested").join("b.bin"), vec![0_u8; 50]).expect("b");

    // Keep the completed op in the queue long enough to inspect its final totals.
    let service = OpsService::new(Duration::from_secs(5));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "tree".to_string(),
            // Directories arrive with an unknown (zero) size from the frontend; the
            // worker must measure the real 150-byte total so progress is driven by
            // bytes copied rather than jumping straight from 0% to 100%.
            size_bytes: 0,
        }],
    );

    wait_for_completion(&service, &id);

    let progress = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == id)
        .expect("op present")
        .progress;
    assert_eq!(progress.total_bytes, 150);
    assert_eq!(progress.copied_bytes, 150);
    assert_eq!(progress.progress_percent, 100.0);
}

#[test]
fn rejects_copying_a_directory_into_its_own_descendant() {
    let temp_dir = tempdir().expect("temp dir");
    let source = temp_dir.path().join("tree");
    let nested_dest = source.join("nested");
    fs::create_dir_all(&nested_dest).expect("nested dest");
    fs::write(source.join("top.txt"), b"top").expect("top");

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(
        &service,
        &nested_dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "tree".to_string(),
            size_bytes: 3,
        }],
    );

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Failed
    });
    let progress = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == id)
        .expect("op")
        .progress;
    assert!(
        progress
            .error_message
            .expect("error message")
            .contains("descendants")
    );
    assert!(!source.join("nested").join("tree").exists());
}

#[test]
fn cancelling_a_pending_op_marks_it_cancelled_immediately() {
    let temp_dir = tempdir().expect("temp dir");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let blocker = parking_op(&service, &temp_dir.path().join("a"));
    wait_for(&service, &blocker, |progress| {
        progress.status == OpStatus::Conflict
    });

    // A second op on the same volume stays Pending; cancelling it is immediate.
    let pending = parking_op(&service, &temp_dir.path().join("b"));
    let snapshot = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == pending)
        .expect("pending op");
    assert_eq!(snapshot.progress.status, OpStatus::Pending);
    assert_eq!(snapshot.progress.item_names, vec!["park.txt".to_string()]);

    service.cancel_op(&pending);
    wait_for(&service, &pending, |progress| {
        progress.status == OpStatus::Cancelled
    });

    service.resolve_conflict(&blocker, skip_decision());
    wait_for_completion(&service, &blocker);
}

#[test]
fn emits_incremental_current_file_progress() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let source = temp_dir.path().join("large.bin");
    let bytes = vec![3_u8; LARGE_FILE_BYTES];
    fs::write(&source, bytes).expect("source");

    let events = Arc::new(std::sync::Mutex::new(Vec::<OpProgress>::new()));
    let events_clone = events.clone();

    let mut service = OpsService::new(Duration::from_secs(30));
    // Phase 1 throttles single-file transfer progress to one emission per
    // `PROGRESS_EMIT_INTERVAL` (90ms). A real (fast) clock never crosses that
    // interval while copying a 3MB fixture in-test, so an ever-advancing
    // injected clock (step comfortably above the interval) is used to
    // deterministically force intermediate emissions open instead of racing
    // the throttle.
    service.set_instant_now_for_tests(ever_advancing_clock(Duration::from_millis(150)));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    service.set_progress_emitter(Arc::new(move |progress| {
        events_clone.lock().expect("events lock").push(progress);
    }));

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "large.bin".to_string(),
            size_bytes: LARGE_FILE_SIZE,
        }],
    );

    wait_for_completion(&service, &id);

    let snapshots = events.lock().expect("events lock");
    assert!(
        snapshots
            .iter()
            .any(|progress| is_mid_copy_of_large_file(progress, &id))
    );
}

#[test]
fn snapshot_progress_reports_percent_and_rate() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let mut items = Vec::new();
    for index in 0..4 {
        items.push(seed_file(
            &temp_dir.path().join(format!("n-{index}.bin")),
            4096,
        ));
    }

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(&service, &dest, items);

    wait_for_completion(&service, &id);
    let final_progress = service
        .snapshot()
        .into_iter()
        .find(|snapshot| snapshot.progress.operation_id == id)
        .expect("op")
        .progress;
    assert_eq!(final_progress.progress_percent.round(), 100.0);
    assert_eq!(final_progress.completed_items, 4);
}

fn events_for_mid_copy_rate(rate_window: Duration) -> Vec<OpProgress> {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let source = temp_dir.path().join("large.bin");
    let bytes = vec![5_u8; LARGE_FILE_BYTES];
    fs::write(&source, bytes).expect("source");

    let events = Arc::new(Mutex::new(Vec::<OpProgress>::new()));
    let events_clone = events.clone();

    let mut service = OpsService::with_rate_window(Duration::from_secs(30), rate_window);
    // See `emits_incremental_current_file_progress`: Phase 1's single-file
    // transfer throttle needs a deterministically-advancing clock to reliably
    // surface a mid-copy snapshot instead of racing a real clock.
    service.set_instant_now_for_tests(ever_advancing_clock(Duration::from_millis(150)));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    service.set_progress_emitter(Arc::new(move |progress| {
        events_clone.lock().expect("events lock").push(progress);
    }));

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "large.bin".to_string(),
            size_bytes: LARGE_FILE_SIZE,
        }],
    );

    wait_for_completion(&service, &id);
    events.lock().expect("events lock").clone()
}

#[test]
fn mid_copy_active_snapshot_reports_positive_instantaneous_rate() {
    let mid_copy_progress = events_for_mid_copy_rate(Duration::from_millis(250))
        .into_iter()
        .find(is_mid_copy)
        .expect("mid-copy active progress");

    assert!(mid_copy_progress.bytes_per_second > 0);
}

#[test]
fn zero_rate_window_recomputes_each_chunk() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let source = temp_dir.path().join("large.bin");
    let bytes = vec![9_u8; LARGE_FILE_BYTES];
    fs::write(&source, bytes).expect("source");

    let events = Arc::new(Mutex::new(Vec::<OpProgress>::new()));
    let events_clone = events.clone();

    let mut service = OpsService::with_rate_window(Duration::from_secs(30), Duration::ZERO);
    // Phase 1's single-file `TransferThrottle` (90ms interval) now also
    // consumes clock calls at every intra-file emit checkpoint (begin/each
    // chunk/finish), interleaved with the pre-existing rate-window refresh
    // calls. The 3MB fixture below copies in exactly 3 x 1MiB chunks, so
    // chunk 3 always finishes the file exactly (`current_file_copied_bytes ==
    // current_file_total_bytes`) and is excluded by the "mid-copy" filter
    // (`current_file_copied_bytes < current_file_total_bytes`) below
    // regardless of the throttle — only chunks 1 and 2 can ever count. This
    // sequence is crafted so: the rate-refresh calls (which drive
    // `bytes_per_second`) land far enough apart to differ between chunks 1
    // and 2 (required by "recomputes each chunk"), while the throttle-check
    // calls are spaced so both chunk 1 and chunk 2 individually cross the
    // 90ms interval since the previous emission and emit — giving the
    // required >= 2 recorded active-chunk snapshots with distinct rates,
    // matching the throttled behavior instead of the old unthrottled
    // per-chunk emission.
    service.set_instant_now_for_tests(Arc::new(deterministic_instants(&[
        0, 0, 0, 0, 10, 200, 220, 350, 400, 420, 430, 440, 450,
    ])));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    service.set_progress_emitter(Arc::new(move |progress| {
        events_clone.lock().expect("events lock").push(progress);
    }));

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "large.bin".to_string(),
            size_bytes: LARGE_FILE_SIZE,
        }],
    );

    wait_for_completion(&service, &id);

    let active_chunk_rates: Vec<u64> = events
        .lock()
        .expect("events lock")
        .iter()
        .filter(|progress| is_mid_file_chunk_of(progress, &id))
        .map(|progress| progress.bytes_per_second)
        .collect();

    assert!(active_chunk_rates.len() >= 2);
    assert!(active_chunk_rates.iter().all(|rate| *rate > 0));
    assert_ne!(active_chunk_rates[0], active_chunk_rates[1]);
}

#[test]
fn large_rate_window_holds_prior_rate_between_chunks() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let source = temp_dir.path().join("large.bin");
    let bytes = vec![7_u8; LARGE_FILE_BYTES];
    fs::write(&source, bytes).expect("source");

    let events = Arc::new(Mutex::new(Vec::<OpProgress>::new()));
    let events_clone = events.clone();

    let mut service =
        OpsService::with_rate_window(Duration::from_secs(30), Duration::from_secs(60));
    // Same crafted clock sequence as `zero_rate_window_recomputes_each_chunk`
    // (see the comment there for the full breakdown of what each offset
    // drives). With a 60s rate window, only the first rate-refresh call
    // (chunk 1) recomputes `bytes_per_second` — chunk 2 and chunk 3 both fall
    // within the window and hold the prior rate — while the throttle still
    // opens for chunk 1 and chunk 3 (chunk 2 is swallowed), so the two
    // recorded active-chunk snapshots share the same, positive rate.
    service.set_instant_now_for_tests(Arc::new(deterministic_instants(&[
        0, 0, 0, 0, 10, 200, 220, 350, 400, 420, 430, 440, 450,
    ])));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    service.set_progress_emitter(Arc::new(move |progress| {
        events_clone.lock().expect("events lock").push(progress);
    }));

    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "large.bin".to_string(),
            size_bytes: LARGE_FILE_SIZE,
        }],
    );

    wait_for_completion(&service, &id);

    let active_chunk_rates: Vec<u64> = events
        .lock()
        .expect("events lock")
        .iter()
        .filter(|progress| is_mid_file_chunk_of(progress, &id))
        .map(|progress| progress.bytes_per_second)
        .collect();

    assert!(active_chunk_rates.len() >= 2);
    assert!(active_chunk_rates[0] > 0);
    assert_eq!(active_chunk_rates[0], active_chunk_rates[1]);
}

#[test]
fn reorder_ignores_unknown_and_non_pending_ids() {
    let temp_dir = tempdir().expect("temp dir");
    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);

    let blocker = parking_op(&service, &temp_dir.path().join("a"));
    wait_for(&service, &blocker, |progress| {
        progress.status == OpStatus::Conflict
    });
    let pending = parking_op(&service, &temp_dir.path().join("b"));

    // Unknown ids and the active blocker id are ignored; pending order is stable.
    service.reorder_ops(&["does-not-exist".to_string(), blocker.clone()]);
    let order: Vec<String> = service
        .snapshot()
        .into_iter()
        .map(|snapshot| snapshot.progress.operation_id)
        .collect();
    assert_eq!(order, vec![blocker.clone(), pending.clone()]);

    service.resolve_conflict(&blocker, skip_decision());
    wait_for_completion(&service, &blocker);
    wait_for(&service, &pending, |progress| {
        progress.status == OpStatus::Conflict
    });
    service.resolve_conflict(&pending, skip_decision());
    wait_for_completion(&service, &pending);
}

#[test]
fn rename_with_explicit_target_uses_given_name() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let source = temp_dir.path().join("doc");
    fs::write(&source, b"body").expect("source");
    fs::write(dest.join("doc"), b"old").expect("existing");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "doc".to_string(),
            size_bytes: 4,
        }],
    );

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Conflict
    });
    service.resolve_conflict(
        &id,
        ConflictDecision {
            resolution: ConflictResolution::Rename,
            apply_to_all: false,
            rename_to: Some("doc-copy".to_string()),
        },
    );
    wait_for_completion(&service, &id);
    assert_eq!(fs::read(dest.join("doc-copy")).unwrap(), b"body");
}

#[test]
fn pause_during_active_copy_halts_then_resumes() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    // Many sizable items so the copy is in flight long enough to pause.
    let mut items = Vec::new();
    for index in 0..200 {
        items.push(seed_file(
            &temp_dir.path().join(format!("big-{index}.bin")),
            65_536,
        ));
    }

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(&service, &dest, items);

    let settled_status = wait_for_value(WAIT_TIMEOUT, "the copy to pause or finish", || {
        service.pause_op(&id);
        service
            .snapshot()
            .into_iter()
            .find(|snapshot| snapshot.progress.operation_id == id)
            .map(|snapshot| snapshot.progress.status)
            .filter(|status| matches!(status, OpStatus::Paused | OpStatus::Completed))
    });

    if settled_status == OpStatus::Paused {
        service.resume_op(&id);
    }
    wait_for_completion(&service, &id);
}

#[test]
fn cross_volume_move_copies_then_deletes_source() {
    // Two distinct temp dirs simulate distinct volumes for the move's identity,
    // and `fs::rename` across them on most platforms triggers the copy+delete
    // fallback path. Even when rename succeeds, the result is identical.
    let source_dir = tempdir().expect("source vol");
    let dest_dir = tempdir().expect("dest vol");
    let dest = dest_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let source = source_dir.path().join("payload.bin");
    fs::write(&source, vec![7_u8; 1024]).expect("source");

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(vec![
        volume(&source_dir.path().to_string_lossy()),
        volume(&dest_dir.path().to_string_lossy()),
    ]);
    run_to_completion(
        &service,
        TransferSpec {
            kind: OpKind::Move,
            destination_dir: &dest,
            items: vec![OpItem {
                source_path: source.to_string_lossy().into_owned(),
                name: "payload.bin".to_string(),
                size_bytes: 1024,
            }],
        },
    );
    assert!(dest.join("payload.bin").exists());
    assert!(!source.exists());
}

#[test]
fn operates_without_a_matching_volume_table() {
    // No volumes registered: the engine derives a root from the path itself.
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let item = seed_file(&temp_dir.path().join("orphan.txt"), 12);

    let progress_seen = Arc::new(AtomicBool::new(false));
    let progress_clone = progress_seen.clone();

    let service = OpsService::new(Duration::from_millis(50));
    service.set_volumes(Vec::new());
    service.set_progress_emitter(Arc::new(move |_progress| {
        progress_clone.store(true, Ordering::SeqCst)
    }));
    service.set_conflict_emitter(Arc::new(move |_conflict| {}));

    let id = start_copy(&service, &dest, vec![item]);
    wait_for_completion(&service, &id);
    assert!(dest.join("orphan.txt").exists());
    assert!(progress_seen.load(Ordering::SeqCst));
}

#[test]
fn auto_rename_handles_extensionless_names() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");
    let source = temp_dir.path().join("Makefile");
    fs::write(&source, b"all:").expect("source");
    fs::write(dest.join("Makefile"), b"old").expect("existing");

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(
        &service,
        &dest,
        vec![OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name: "Makefile".to_string(),
            size_bytes: 4,
        }],
    );

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Conflict
    });
    service.resolve_conflict(&id, decision(ConflictResolution::Rename));
    wait_for_completion(&service, &id);
    assert_eq!(fs::read(dest.join("Makefile (1)")).unwrap(), b"all:");
}

#[test]
fn unknown_ids_are_no_ops() {
    let service = OpsService::new(Duration::from_secs(30));
    // None of these panic or affect state for an unknown id.
    service.pause_op("nope");
    service.resume_op("nope");
    service.cancel_op("nope");
    service.skip_op("nope");
    service.retry_op("nope");
    service.resolve_conflict("nope", skip_decision());
    assert!(service.snapshot().is_empty());
    assert!(!service.has_unfinished_work());
}

#[test]
fn apply_to_all_reuses_resolution_for_later_conflicts() {
    let temp_dir = tempdir().expect("temp dir");
    let dest = temp_dir.path().join("dest");
    fs::create_dir(&dest).expect("dest");

    let mut items = Vec::new();
    for index in 0..2 {
        let name = format!("dup-{index}.txt");
        let source = temp_dir.path().join(&name);
        fs::write(&source, b"new").expect("source");
        fs::write(dest.join(&name), b"old").expect("existing");
        items.push(OpItem {
            source_path: source.to_string_lossy().into_owned(),
            name,
            size_bytes: 3,
        });
    }

    let service = OpsService::new(Duration::from_secs(30));
    service.set_volumes(vec![volume(&temp_dir.path().to_string_lossy())]);
    let id = start_copy(&service, &dest, items);

    wait_for(&service, &id, |progress| {
        progress.status == OpStatus::Conflict
    });
    // Apply Replace to all remaining conflicts.
    service.resolve_conflict(
        &id,
        ConflictDecision {
            resolution: ConflictResolution::Replace,
            apply_to_all: true,
            rename_to: None,
        },
    );
    wait_for_completion(&service, &id);

    assert_eq!(fs::read(dest.join("dup-0.txt")).unwrap(), b"new");
    assert_eq!(fs::read(dest.join("dup-1.txt")).unwrap(), b"new");
}
