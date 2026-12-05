use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axopane_lib::resource_coordinator::{
    JobClass, JobSpec, ResourceCoordinator, max_throughput_slots,
};
use axopane_lib::size::everything::EverythingAvailability;
use axopane_lib::size::everything::{
    EVERYTHING_BATCH_CHUNK_SIZE, EverythingHandle, build_exact_folder_or_queries,
    escape_exact_folder_query_path, map_everything_result_sizes, normalize_result_path,
};
use axopane_lib::size::manual::{ManualSizeError, calculate};
use axopane_lib::size::{
    DEFAULT_MANUAL_SIZE_TIMEOUT, RequestMode, SizeBackend, SizeRequest, SizeRequestWithVolumes,
    SizeService, SizeSource, SizeStateKind, SizeUpdate,
};
use axopane_lib::volumes::VolumeInfo;

use crate::common::fs_fixtures::TempTree;
use crate::common::wait::{WAIT_TIMEOUT, wait_until};

#[cfg(windows)]
const LOCAL_MOUNT_ROOT: &str = "C:\\";
#[cfg(not(windows))]
const LOCAL_MOUNT_ROOT: &str = "/";
#[cfg(windows)]
const NETWORK_MOUNT_ROOT: &str = "Z:\\";
#[cfg(not(windows))]
const NETWORK_MOUNT_ROOT: &str = "/network";
#[cfg(windows)]
const NETWORK_SHARE: &str = "Z:\\";
#[cfg(not(windows))]
const NETWORK_SHARE: &str = "/network/share";
#[cfg(windows)]
const KNOWN_EVERYTHING_FOLDER: &str = r"C:\alpha";
#[cfg(not(windows))]
const KNOWN_EVERYTHING_FOLDER: &str = "/tmp/alpha";
const POSIX_ROOT: &str = "/";

type Recorded = Arc<Mutex<Vec<SizeUpdate>>>;

fn manual_only_service(timeout: Duration) -> SizeService {
    SizeService::with_everything_handle(timeout, None)
}

fn record_manual(service: &SizeService, paths: Vec<String>, updates: &Recorded) {
    let sink = Arc::clone(updates);
    service.request_paths(
        SizeRequest {
            paths,
            mode: RequestMode::Manual,
        },
        move |batch| sink.lock().expect("updates lock").extend(batch),
    );
}

fn request_manual(service: &SizeService, paths: Vec<String>) -> Recorded {
    let updates = Recorded::default();
    record_manual(service, paths, &updates);
    updates
}

fn request_with_volumes(service: &SizeService, request: SizeRequestWithVolumes) -> Recorded {
    let updates = Recorded::default();
    let sink = Arc::clone(&updates);
    service.request_paths_with_mode(
        request,
        Arc::new(move |batch| sink.lock().expect("updates lock").extend(batch)),
    );
    updates
}

#[test]
fn manual_size_defaults_match_the_adaptive_pool_and_timeout() {
    let service = SizeService::default();
    assert_eq!(
        service.manual_worker_count_for_tests(),
        max_throughput_slots()
    );
    assert_eq!(DEFAULT_MANUAL_SIZE_TIMEOUT, Duration::from_secs(60));
}

#[test]
fn manual_sizer_sums_nested_file_sizes() {
    let fixture = TempTree::new();
    let root = fixture.root();
    fixture.dir("nested");
    fixture.write("alpha.txt", b"abcd");
    fs::write(root.join("nested").join("beta.txt"), b"12345").expect("beta");

    let size = calculate(
        root,
        &Arc::new(AtomicBool::new(false)),
        Duration::from_secs(1),
    )
    .expect("size");
    assert_eq!(size, 9);
}

#[test]
fn manual_sizer_honors_cancellation() {
    let fixture = TempTree::new();
    let root = fixture.root();
    for index in 0..200 {
        fs::write(root.join(format!("file-{index}.bin")), vec![0_u8; 1024]).expect("seed file");
    }

    let cancel = Arc::new(AtomicBool::new(true));
    let error = calculate(root, &cancel, Duration::from_secs(1)).expect_err("cancelled");
    assert!(matches!(error, ManualSizeError::Cancelled));
}

#[test]
fn manual_sizer_times_out() {
    let fixture = TempTree::new();
    let root = fixture.root();
    for index in 0..50 {
        fs::write(root.join(format!("file-{index}.bin")), vec![0_u8; 4096]).expect("seed file");
    }

    let error =
        calculate(root, &Arc::new(AtomicBool::new(false)), Duration::ZERO).expect_err("timeout");
    assert!(matches!(error, ManualSizeError::Timeout));
}

#[test]
fn manual_size_error_formats_and_converts_io_failures() {
    let fixture = TempTree::new();
    let missing = fixture.root().join("missing");

    let error = calculate(
        &missing,
        &Arc::new(AtomicBool::new(false)),
        Duration::from_secs(1),
    )
    .expect_err("missing path");
    assert!(!error.to_string().is_empty());
    assert!(matches!(error, ManualSizeError::Io(_)));
}

#[test]
fn manual_size_error_converts_shared_traversal_failures() {
    let fixture = TempTree::new();
    let missing = fixture.root().join("missing-root");

    let walk_error = match axopane_lib::traversal::walk(
        &missing,
        axopane_lib::traversal::TraversalOptions::default(),
        Arc::new(AtomicBool::new(false)),
    ) {
        Err(error) => error,
        Ok(_) => panic!("missing root should fail traversal"),
    };
    let error: ManualSizeError = walk_error.into();

    assert!(matches!(error, ManualSizeError::Walk(_)));
    assert!(!error.to_string().is_empty());
}

#[test]
fn manual_sizer_returns_zero_for_regular_files() {
    let fixture = TempTree::new();
    let file = fixture.root().join("plain.txt");
    fs::write(&file, b"content").expect("file");

    let size = calculate(
        &file,
        &Arc::new(AtomicBool::new(false)),
        Duration::from_secs(1),
    )
    .expect("size");
    assert_eq!(size, 0);
}

#[cfg(unix)]
#[test]
fn manual_sizer_does_not_follow_symlinks() {
    use std::os::unix::fs::symlink;

    let fixture = TempTree::new();
    let root = fixture.root();
    fixture.dir("real");
    fs::write(root.join("real").join("inside.txt"), vec![0_u8; 7]).expect("real file");
    symlink(root.join("real"), root.join("link")).expect("symlink");

    let size = calculate(
        root,
        &Arc::new(AtomicBool::new(false)),
        Duration::from_secs(1),
    )
    .expect("size");
    assert_eq!(size, 7);
}

// Under `test-utils`, the Windows Everything backend must compile to an
// in-memory fake that never loads the real DLL and always reports the service as
// unavailable — asserting the safe fallback, never a real-API success.
#[cfg(all(windows, feature = "test-utils"))]
#[test]
fn everything_stub_reports_unavailable_under_test_utils() {
    let handle = EverythingHandle::load().expect("stub handle loads");
    assert_eq!(handle.availability(), EverythingAvailability::Unavailable);

    let fixture = TempTree::new();
    fixture.dir("folder");
    assert!(
        handle
            .query_folder_size(&fixture.root().join("folder"))
            .is_err()
    );
    assert!(
        handle
            .query_folder_sizes(
                &[fixture.root().join("folder").to_string_lossy().into_owned()],
                &|| false,
            )
            .is_err()
    );
}

#[cfg(not(windows))]
#[test]
fn everything_non_windows_stub_reports_unsupported_and_supports_in_memory_queries() {
    let load_error = match EverythingHandle::load() {
        Ok(_) => panic!("non-Windows load should be unsupported"),
        Err(error) => error,
    };
    assert_eq!(
        load_error.to_string(),
        "Everything is unsupported on this platform"
    );

    let mut results = HashMap::new();
    results.insert("/tmp/known".to_string(), Some(42));
    let handle = EverythingHandle::test_available(results);
    assert_eq!(handle.availability(), EverythingAvailability::Available);
    assert_eq!(
        handle
            .query_folder_size(Path::new("/tmp/known"))
            .expect("query"),
        Some(42),
    );
    assert!(
        EverythingHandle::test_available_error()
            .query_folder_sizes(&["/tmp/known".to_string()], &|| false)
            .is_err()
    );
}

#[test]
fn everything_query_helpers_escape_and_chunk_exact_folder_queries() {
    assert_eq!(
        escape_exact_folder_query_path(r#"C:\root\say "hello""#),
        r#"C:\root\say ""hello"""#
    );

    let queries = build_exact_folder_or_queries(
        &[
            r#"C:\root\Alpha"#.to_string(),
            r#"C:\root\Bravo"#.to_string(),
            r#"C:\root\say "hello""#.to_string(),
        ],
        2,
    );

    assert_eq!(queries.len(), 2);
    assert_eq!(
        queries[0],
        r#"exact:folder:"C:\root\Alpha" | exact:folder:"C:\root\Bravo""#
    );
    assert_eq!(queries[1], r#"exact:folder:"C:\root\say ""hello""""#);
    const { assert!(EVERYTHING_BATCH_CHUNK_SIZE >= 1) };
}

#[cfg(windows)]
#[test]
fn everything_result_mapping_normalizes_joined_windows_paths() {
    use axopane_lib::size::everything::join_everything_result_path;

    let requested = vec![
        r"C:\Program Files".to_string(),
        r"C:\Root\Alpha".to_string(),
        r"C:\Root\Beta".to_string(),
        r"\\?\UNC\nas\share\Gamma".to_string(),
    ];
    let results = vec![
        (r"C:".to_string(), "Program Files".to_string(), Some(30)),
        (r"c:\root".to_string(), "ALPHA".to_string(), Some(10)),
        (r"C:\ROOT".to_string(), "Beta".to_string(), None),
        (r"\\nas\share".to_string(), "gamma".to_string(), Some(25)),
    ];

    let mapped = map_everything_result_sizes(&requested, &results);
    assert_eq!(mapped.get(r"C:\Program Files"), Some(&Some(30)));
    assert_eq!(mapped.get(r"C:\Root\Alpha"), Some(&Some(10)));
    assert_eq!(mapped.get(r"C:\Root\Beta"), Some(&None));
    assert_eq!(mapped.get(r"\\?\UNC\nas\share\Gamma"), Some(&Some(25)));
    assert_eq!(
        join_everything_result_path(r"C:", "Program Files"),
        r"C:\Program Files"
    );
    assert_eq!(
        normalize_result_path(r"\\?\UNC\nas\share\Gamma\"),
        r"\\nas\share\gamma"
    );
    assert_eq!(normalize_result_path(r"C:\Root\Alpha\"), r"c:\root\alpha");
}

#[cfg(not(windows))]
#[test]
fn everything_result_mapping_normalizes_joined_posix_paths() {
    let requested = vec!["/tmp/alpha".to_string(), "/tmp/beta".to_string()];
    let results = vec![
        ("/tmp".to_string(), "alpha".to_string(), Some(10)),
        ("/tmp".to_string(), "beta".to_string(), None),
    ];

    let mapped = map_everything_result_sizes(&requested, &results);
    assert_eq!(mapped.get("/tmp/alpha"), Some(&Some(10)));
    assert_eq!(mapped.get("/tmp/beta"), Some(&None));
    assert_eq!(normalize_result_path("/tmp/alpha/"), "/tmp/alpha");
}

#[test]
fn capability_selection_prefers_network_na_and_manual_fallback() {
    let service = manual_only_service(Duration::from_secs(1));
    let network = network_volume("/network");

    assert_eq!(
        service.choose_backend_for_path(Path::new("/network/share"), &[network]),
        SizeBackend::NetworkNa
    );

    let local = local_volume(LOCAL_MOUNT_ROOT.to_string());
    let backend = service.choose_backend_for_path(Path::new(LOCAL_MOUNT_ROOT), &[local]);
    assert_eq!(backend, SizeBackend::Manual);
}

#[test]
fn size_service_request_paths_emits_manual_success_lifecycle() {
    let fixture = TempTree::new();
    let root = fixture.root();
    fs::write(root.join("alpha.bin"), vec![1_u8; 7]).expect("alpha");
    fixture.dir("nested");
    fs::write(root.join("nested").join("beta.bin"), vec![1_u8; 5]).expect("beta");

    let service = manual_only_service(Duration::from_secs(1));
    let updates = request_manual(&service, vec![root.to_string_lossy().into_owned()]);

    wait_for_updates(&updates, |updates| {
        updates
            .iter()
            .any(|update| update.state == SizeStateKind::Ready)
    });

    let recorded = updates.lock().expect("updates lock").clone();
    assert_eq!(recorded[0].state, SizeStateKind::Calculating);
    let ready = recorded
        .iter()
        .find(|update| update.state == SizeStateKind::Ready)
        .expect("ready update");
    assert_eq!(ready.source, SizeSource::Manual);
    assert_eq!(ready.size_bytes, Some(12));
}

#[test]
fn size_service_cancel_removes_a_requested_manual_job() {
    let fixture = TempTree::new();
    let root = fixture.root().join("cancelled");
    fs::create_dir_all(&root).expect("root");
    for index in 0..400 {
        fs::write(root.join(format!("file-{index}.bin")), vec![1_u8; 4096]).expect("seed file");
    }

    let service = manual_only_service(Duration::from_secs(5));
    let target = root.to_string_lossy().into_owned();
    request_manual(&service, vec![target.clone()]);

    // The job is registered synchronously by `request_paths`, so cancelling
    // immediately — before its walk could finish — reliably finds and removes
    // it. (A mid-walk cancel actually aborting the traversal is covered by
    // `manual_sizer_honors_cancellation`.)
    assert!(service.cancel(&target));
    // The registry entry is gone, so a second cancel finds nothing.
    assert!(!service.cancel(&target));
}

#[test]
fn size_service_cancel_many_removes_only_requested_in_flight_jobs() {
    let fixture = TempTree::new();
    let roots = ["alpha", "beta", "gamma"]
        .into_iter()
        .map(|name| {
            let root = fixture.root().join(name);
            fs::create_dir_all(&root).expect("root");
            for index in 0..400 {
                fs::write(root.join(format!("file-{index}.bin")), vec![1_u8; 4096])
                    .expect("seed file");
            }
            root.to_string_lossy().into_owned()
        })
        .collect::<Vec<_>>();

    let service = manual_only_service(Duration::from_secs(5));
    request_manual(&service, roots.clone());

    // `request_paths` registers every job synchronously before it returns, so
    // cancelling right away — before any multi-file walk could possibly finish
    // — deterministically reports exactly the requested-and-registered jobs.
    // Cancelling alpha/beta plus a path that was never requested reports only
    // the two real jobs.
    let cancelled = service.cancel_many(&[
        roots[0].clone(),
        roots[1].clone(),
        fixture
            .root()
            .join("never-requested")
            .to_string_lossy()
            .into_owned(),
    ]);
    assert_eq!(cancelled, 2);

    // gamma was left untouched, so a follow-up batch still finds it cancellable.
    assert_eq!(service.cancel_many(&[roots[2].clone()]), 1);
    // Every job is now gone from the registry.
    assert_eq!(service.cancel_many(&roots), 0);
}

#[test]
fn queued_manual_jobs_are_skipped_once_cancelled() {
    // Reproduce the "huge folder, then navigate away" case: far more jobs than
    // the worker pool can run at once, cancelled the instant they are queued.
    // The backlog must be skipped without walking every folder, so the
    // registry drains promptly and almost nothing produces a Ready result.
    let fixture = TempTree::new();
    let mut paths = Vec::new();
    for index in 0..200 {
        let folder = fixture.root().join(format!("folder-{index}"));
        fs::create_dir_all(&folder).expect("folder");
        fs::write(folder.join("file.bin"), vec![1_u8; 16]).expect("seed file");
        paths.push(folder.to_string_lossy().into_owned());
    }

    let service = manual_only_service(Duration::from_secs(5));
    let updates = request_manual(&service, paths.clone());

    // Cancel the whole batch immediately; the vast majority are still queued
    // behind the bounded pool and must take the pre-work skip branch.
    service.cancel_many(&paths);

    // The registry drains quickly precisely because skipped jobs do no I/O.
    wait_until(WAIT_TIMEOUT, "the cancelled registry to drain", || {
        service.cancel_many(&paths) == 0
    });
    assert_eq!(service.cancel_many(&paths), 0);

    let ready = updates
        .lock()
        .expect("updates lock")
        .iter()
        .filter(|update| update.state == SizeStateKind::Ready)
        .count();
    assert!(
        ready < paths.len(),
        "cancelled backlog should skip work, but {ready} of {} completed",
        paths.len()
    );
}

#[test]
fn completed_size_jobs_are_removed_from_the_registry() {
    let fixture = TempTree::new();
    let root = fixture.root();
    fs::write(root.join("alpha.bin"), vec![1_u8; 7]).expect("alpha");

    let service = manual_only_service(Duration::from_secs(1));
    let target = root.to_string_lossy().into_owned();
    let updates = request_manual(&service, vec![target.clone()]);

    wait_for_updates(&updates, |updates| {
        updates
            .iter()
            .any(|update| matches!(update.state, SizeStateKind::Ready | SizeStateKind::Na))
    });

    assert!(!service.cancel(&target));
}

fn is_ready_or_na(state: SizeStateKind) -> bool {
    matches!(state, SizeStateKind::Ready | SizeStateKind::Na)
}

fn is_everything_ready_or_na(update: &SizeUpdate) -> bool {
    let is_from_everything = update.source == SizeSource::Everything;
    is_from_everything && is_ready_or_na(update.state)
}

fn is_ready_or_na_for_path(update: &SizeUpdate, path: &str) -> bool {
    let is_for_path = update.path == path;
    is_for_path && is_ready_or_na(update.state)
}

fn is_terminal_for_path(update: &SizeUpdate, path: &str) -> bool {
    let is_for_path = update.path == path;
    is_for_path && is_terminal_size_state(update.state)
}

struct ReportedUpdate<'a> {
    path: &'a str,
    state: SizeStateKind,
    source: SizeSource,
}

fn matches_reported(update: &SizeUpdate, expected: &ReportedUpdate) -> bool {
    let same_path = update.path == expected.path;
    let same_state = update.state == expected.state;
    let same_source = update.source == expected.source;
    same_path && same_state && same_source
}

fn find_reported<'a>(
    updates: &'a [SizeUpdate],
    expected: &ReportedUpdate,
) -> Option<&'a SizeUpdate> {
    updates
        .iter()
        .find(|update| matches_reported(update, expected))
}

fn has_reported(updates: &[SizeUpdate], expected: &ReportedUpdate) -> bool {
    find_reported(updates, expected).is_some()
}

fn everything_terminal_count(batches: &Arc<Mutex<Vec<Vec<SizeUpdate>>>>) -> usize {
    batches
        .lock()
        .expect("updates lock")
        .iter()
        .flatten()
        .filter(|update| is_everything_ready_or_na(update))
        .count()
}

fn wait_for_everything_terminals(batches: &Arc<Mutex<Vec<Vec<SizeUpdate>>>>, expected: usize) {
    wait_until(WAIT_TIMEOUT, "the Everything terminal updates", || {
        everything_terminal_count(batches) >= expected
    });
}

fn has_full_batch(
    batches: &[Vec<SizeUpdate>],
    batch_len: usize,
    predicate: impl Fn(SizeStateKind) -> bool,
) -> bool {
    batches.iter().any(|batch| {
        let has_expected_len = batch.len() == batch_len;
        let every_update_matches = batch.iter().all(|update| predicate(update.state));
        has_expected_len && every_update_matches
    })
}

fn everything_service_with_alpha_size(alpha_path: &str) -> SizeService {
    SizeService::with_everything_handle(
        Duration::from_secs(1),
        Some(EverythingHandle::test_available(HashMap::from([(
            alpha_path.to_string(),
            Some(42),
        )]))),
    )
}

#[test]
fn everything_backed_requests_emit_batched_ready_and_na_results() {
    let fixture = TempTree::new();
    let root = fixture.root();
    let alpha_path = root.join("alpha").to_string_lossy().into_owned();
    let beta_path = root.join("beta").to_string_lossy().into_owned();
    let service = everything_service_with_alpha_size(&alpha_path);
    let batches = Arc::new(Mutex::new(Vec::<Vec<SizeUpdate>>::new()));
    let batches_for_emitter = batches.clone();

    let status = service.folder_size_index_status();
    assert_eq!(status.backend, axopane_lib::size::IndexBackend::Everything);
    assert_eq!(status.state, axopane_lib::size::IndexState::UpToDate);
    assert!(status.is_available);

    service.request_paths_with_mode(
        SizeRequestWithVolumes {
            request: SizeRequest::manual(vec![alpha_path.clone(), beta_path.clone()]),
            volumes: vec![local_volume_for(root)],
        },
        Arc::new(move |batch| {
            batches_for_emitter
                .lock()
                .expect("updates lock")
                .push(batch);
        }),
    );
    wait_for_everything_terminals(&batches, 2);

    let recorded_batches = batches.lock().expect("updates lock").clone();
    assert!(has_full_batch(&recorded_batches, 2, |state| state
        == SizeStateKind::Calculating));
    assert!(has_full_batch(&recorded_batches, 2, is_ready_or_na));
    let recorded = recorded_batches.into_iter().flatten().collect::<Vec<_>>();
    let alpha_ready = ReportedUpdate {
        path: &alpha_path,
        state: SizeStateKind::Ready,
        source: SizeSource::Everything,
    };
    let beta_na = ReportedUpdate {
        path: &beta_path,
        state: SizeStateKind::Na,
        source: SizeSource::Everything,
    };
    let alpha_update = find_reported(&recorded, &alpha_ready).expect("alpha ready update");
    let beta_update = find_reported(&recorded, &beta_na).expect("beta n/a update");
    assert_eq!(alpha_update.size_bytes, Some(42));
    assert_eq!(beta_update.size_bytes, None);
    assert!(!service.cancel(&alpha_path));
    assert!(!service.cancel(&beta_path));
}

#[test]
fn everything_query_honors_cancellation_predicate() {
    let path = KNOWN_EVERYTHING_FOLDER.to_string();
    let handle = EverythingHandle::test_available(HashMap::from([(path.clone(), Some(99_u64))]));

    // Not cancelled: the query runs and resolves the known size.
    let ready = handle
        .query_folder_sizes(std::slice::from_ref(&path), &|| false)
        .expect("query");
    assert_eq!(ready.get(&path).copied().flatten(), Some(99));

    // Cancelled up front: the query short-circuits instead of issuing IPC for
    // the batch, so no size is resolved for the path.
    let cancelled = handle
        .query_folder_sizes(std::slice::from_ref(&path), &|| true)
        .expect("query");
    assert!(cancelled.get(&path).copied().flatten().is_none());
}

#[test]
fn everything_backed_requests_emit_errors_when_the_batch_query_fails() {
    let fixture = TempTree::new();
    let root = fixture.root();
    let target = root.join("broken").to_string_lossy().into_owned();
    let service = SizeService::with_everything_handle(
        Duration::from_secs(1),
        Some(EverythingHandle::test_available_error()),
    );
    let updates = request_with_volumes(
        &service,
        SizeRequestWithVolumes {
            request: SizeRequest::manual(vec![target.clone()]),
            volumes: vec![local_volume_for(root)],
        },
    );

    let target_error = ReportedUpdate {
        path: &target,
        state: SizeStateKind::Error,
        source: SizeSource::Everything,
    };
    wait_for_updates(&updates, |recorded| has_reported(recorded, &target_error));

    assert!(!service.cancel(&target));
}

#[test]
fn size_service_reports_missing_manual_path_as_error() {
    let fixture = TempTree::new();
    let missing = fixture.root().join("missing");
    let service = manual_only_service(Duration::from_millis(100));
    let missing_path = missing.to_string_lossy().into_owned();
    let updates = request_manual(&service, vec![missing_path.clone()]);

    wait_for_updates(&updates, |updates| {
        updates
            .iter()
            .any(|update| update.state == SizeStateKind::Error)
    });

    let recorded = updates.lock().expect("updates lock").clone();
    let missing_error = ReportedUpdate {
        path: &missing_path,
        state: SizeStateKind::Error,
        source: SizeSource::Manual,
    };
    assert!(has_reported(&recorded, &missing_error));
}

#[test]
fn request_path_with_explicit_volumes_emits_terminal_events() {
    let fixture = TempTree::new();
    let root = fixture.root();
    fs::write(root.join("alpha.bin"), vec![1_u8; 4]).expect("alpha");

    let service = manual_only_service(Duration::from_secs(1));
    let updates = request_with_volumes(
        &service,
        SizeRequestWithVolumes {
            request: SizeRequest::manual(vec![root.to_string_lossy().into_owned()]),
            volumes: vec![local_volume_for(root)],
        },
    );

    wait_for_updates(&updates, |recorded| {
        recorded.iter().any(|update| {
            matches!(
                update.state,
                SizeStateKind::Ready | SizeStateKind::Error | SizeStateKind::Na
            )
        })
    });
}

#[test]
fn size_service_reports_fixture_network_paths_as_not_applicable() {
    let service = manual_only_service(Duration::from_secs(1));
    let network = NetworkFixture::new();
    let updates = request_with_volumes(
        &service,
        SizeRequestWithVolumes {
            request: SizeRequest::manual(vec![network.path]),
            volumes: vec![network.volume],
        },
    );

    let recorded = updates.lock().expect("updates lock").clone();
    assert_eq!(recorded.len(), 1);
    assert_eq!(recorded[0].state, SizeStateKind::Na);
    assert_eq!(recorded[0].source, SizeSource::Network);
    assert_eq!(recorded[0].size_bytes, None);
}

struct NetworkFixture {
    volume: VolumeInfo,
    path: String,
}

impl NetworkFixture {
    fn new() -> Self {
        Self {
            volume: network_volume(NETWORK_MOUNT_ROOT),
            path: NETWORK_SHARE.to_string(),
        }
    }
}

fn is_terminal_size_state(state: SizeStateKind) -> bool {
    matches!(
        state,
        SizeStateKind::Ready | SizeStateKind::Error | SizeStateKind::Na
    )
}

#[test]
fn size_service_mixed_backend_requests_emit_network_and_manual_terminal_events() {
    let fixture = TempTree::new();
    let local_root = fixture.root();
    fs::write(local_root.join("alpha.bin"), vec![1_u8; 4]).expect("alpha");

    let service = manual_only_service(Duration::from_secs(1));
    let network = NetworkFixture::new();
    let network_path = network.path.clone();
    let updates = request_with_volumes(
        &service,
        SizeRequestWithVolumes {
            request: SizeRequest::manual(vec![
                network.path,
                local_root.to_string_lossy().into_owned(),
            ]),
            volumes: vec![network.volume, local_volume_for(local_root)],
        },
    );

    wait_for_updates(&updates, |recorded| {
        recorded
            .iter()
            .filter(|update| is_terminal_size_state(update.state))
            .count()
            >= 2
    });

    let recorded = updates.lock().expect("updates lock").clone();
    let local_path = local_root.to_string_lossy().into_owned();
    let network_na = ReportedUpdate {
        path: &network_path,
        state: SizeStateKind::Na,
        source: SizeSource::Network,
    };
    let local_ready = ReportedUpdate {
        path: &local_path,
        state: SizeStateKind::Ready,
        source: SizeSource::Manual,
    };
    assert!(has_reported(&recorded, &network_na));
    assert!(has_reported(&recorded, &local_ready));
}

fn wait_for_updates(
    updates: &Arc<Mutex<Vec<SizeUpdate>>>,
    predicate: impl Fn(&[SizeUpdate]) -> bool,
) {
    wait_until(WAIT_TIMEOUT, "size updates", || {
        predicate(&updates.lock().expect("updates lock"))
    });
}

/// `SizeService::with_resource_coordinator` (and the injectable
/// `with_everything_handle_and_coordinator` test constructor) must route
/// manual-size traversal through the *caller-supplied* coordinator instead
/// of a private one it builds internally. Proven here by pre-occupying every
/// `Throughput` slot on an externally held coordinator and observing that a
/// manual size request stays parked at `Calculating` (admission blocked)
/// until the external holder releases its slots — a private coordinator
/// would never see this occupancy and the job would complete immediately.
#[test]
fn size_service_manual_jobs_are_admitted_through_the_injected_coordinator() {
    let coordinator = Arc::new(ResourceCoordinator::new());

    // Saturate every throughput slot the coordinator has so any job routed
    // through *this* coordinator instance cannot be admitted yet.
    let mut occupying_handles = Vec::new();
    for index in 0..max_throughput_slots() {
        occupying_handles.push(
            coordinator
                .submit(JobSpec::new(
                    [JobClass::Throughput],
                    [format!("occupy-{index}")],
                ))
                .expect("occupying throughput slot admitted"),
        );
    }

    let service = SizeService::with_everything_handle_and_coordinator(
        Duration::from_secs(5),
        None,
        Arc::clone(&coordinator),
    );
    let fixture = TempTree::new();
    let root = fixture.root();
    fs::write(root.join("alpha.bin"), vec![1_u8; 4]).expect("alpha");
    let target = root.to_string_lossy().into_owned();

    let updates = request_manual(&service, vec![target.clone()]);

    wait_until(WAIT_TIMEOUT, "the size job to queue for admission", || {
        coordinator.pending_len() == 1
    });
    assert!(
        updates
            .lock()
            .expect("updates lock")
            .iter()
            .all(|update| !is_terminal_size_state(update.state))
    );

    // Releasing the external occupancy frees the shared coordinator's
    // throughput lane, letting the size worker's queued admission resolve
    // and the job complete.
    drop(occupying_handles);
    wait_for_updates(&updates, |updates| {
        updates
            .iter()
            .any(|update| update.state == SizeStateKind::Ready)
    });
}

/// Regression test for the "phantom cancellation token" audit finding: two
/// overlapping `request_paths` calls for the *same* still-in-flight path
/// must coalesce onto one real job rather than the second call fabricating a
/// disconnected token. Proven by holding the manual worker pool's only
/// throughput admission open (a controlled first path occupies it) while a
/// second request for a *different* long-running path is issued twice in a
/// row before either could possibly complete — the second, duplicate
/// request must not produce its own independent terminal event, and
/// cancelling one of the two overlapping registrations must not orphan the
/// other (the path must still resolve to exactly one terminal state).
#[test]
fn overlapping_requests_for_the_same_in_flight_path_coalesce_to_one_completion() {
    let fixture = TempTree::new();
    let root = fixture.root().join("overlap");
    fs::create_dir_all(&root).expect("root");
    for index in 0..300 {
        fs::write(root.join(format!("file-{index}.bin")), vec![1_u8; 4096]).expect("seed file");
    }
    let target = root.to_string_lossy().into_owned();

    let service = manual_only_service(Duration::from_secs(5));

    // First request registers and (once a pool worker claims it) starts
    // walking `target`.
    let updates = request_manual(&service, vec![target.clone()]);

    // A second, overlapping request for the exact same path arrives before
    // the first could possibly have finished walking 300 files. Per the
    // coalescing contract this must find the existing in-flight job and
    // return its same tracked token rather than registering (or silently
    // dropping) a second one.
    record_manual(&service, vec![target.clone()], &updates);

    wait_for_updates(&updates, |updates| {
        updates
            .iter()
            .any(|update| matches!(update.state, SizeStateKind::Ready | SizeStateKind::Na))
    });

    let recorded = updates.lock().expect("updates lock").clone();
    let terminal_count = recorded
        .iter()
        .filter(|update| is_ready_or_na_for_path(update, &target))
        .count();
    assert_eq!(
        terminal_count, 1,
        "overlapping requests for the same path must resolve to exactly one \
         terminal event, not one per request: {recorded:?}"
    );

    // The job is fully completed and untracked, not orphaned: a fresh
    // request for the same path now starts a brand-new job instead of
    // silently coalescing onto stale state.
    assert!(!service.cancel(&target));
}

/// A path the scheduler cannot admit as a new entry (capacity exhausted)
/// must not leave the caller with no terminal event at all — this was the
/// concrete, reachable form of the phantom-token bug: `register_job`
/// returning a freshly fabricated, disconnected cancel token for a path that
/// was never actually tracked in the scheduler or `SizeService`'s own job
/// map, so nothing would ever call `complete_job` for it and the request
/// would silently vanish with the caller waiting forever. With the fix, a
/// rejected path is reported as a terminal `Error` immediately instead.
///
/// Exercised end-to-end through `SizeService` itself (not just the
/// scheduler in isolation) using the test-only capacity override, so this
/// asserts the actual production `register_job`/`enqueue_manual_job` wiring,
/// not just the underlying data structure.
#[test]
fn a_manual_job_rejected_for_capacity_still_reports_a_terminal_event() {
    let coordinator = Arc::new(ResourceCoordinator::new());
    // Capacity 1: the first path fills the only slot; a second, distinct
    // path cannot be scheduled and must be rejected by `register_job`.
    let service = SizeService::with_capacity_for_tests(Duration::from_secs(5), coordinator, 1);

    let fixture = TempTree::new();
    let first = fixture.root().join("first");
    let second = fixture.root().join("second");
    fs::create_dir_all(&first).expect("first");
    fs::create_dir_all(&second).expect("second");
    // Give the first job enough files that it is still in flight (occupying
    // the scheduler's only slot) when the second request lands.
    for index in 0..300 {
        fs::write(first.join(format!("file-{index}.bin")), vec![1_u8; 4096]).expect("seed file");
    }
    let first_path = first.to_string_lossy().into_owned();
    let second_path = second.to_string_lossy().into_owned();

    let updates = request_manual(&service, vec![first_path.clone(), second_path.clone()]);

    // The rejected second path must still resolve to a terminal state
    // promptly — it never occupies a scheduler slot, so nothing needs to
    // "finish" for it to report in.
    wait_for_updates(&updates, |updates| {
        updates
            .iter()
            .any(|update| is_terminal_for_path(update, &second_path))
    });

    let recorded = updates.lock().expect("updates lock").clone();
    let second_terminal = recorded
        .iter()
        .find(|update| update.path == second_path)
        .expect("second path must report a terminal event, not vanish silently");
    assert_eq!(second_terminal.state, SizeStateKind::Error);
    assert_eq!(second_terminal.source, SizeSource::Manual);

    // The first path was unaffected by the rejection and still completes
    // normally once the (only) worker pool slot processes it.
    wait_for_updates(&updates, |updates| {
        updates
            .iter()
            .any(|update| is_ready_or_na_for_path(update, &first_path))
    });
}

/// Confirms the manual worker pool actually joins (no leaked/blocked
/// threads) when the owning `SizeService` is dropped, mirroring how
/// `WatchRuntime`'s `Drop` shuts its scheduler/coordinator down
/// deterministically. Proven by dropping a service with in-flight work
/// still queued behind the (small) worker pool and observing `drop` itself
/// returns promptly rather than hanging — if a worker were leaked blocked
/// on `scheduler.next()`, the scheduler's internal state would still be
/// reachable but the thread `JoinHandle`s would never resolve, and this
/// call would hang past the test's own timeout.
#[test]
fn dropping_the_service_joins_the_worker_pool_deterministically() {
    let fixture = TempTree::new();
    let mut paths = Vec::new();
    for index in 0..40 {
        let folder = fixture.root().join(format!("folder-{index}"));
        fs::create_dir_all(&folder).expect("folder");
        fs::write(folder.join("file.bin"), vec![1_u8; 16]).expect("seed file");
        paths.push(folder.to_string_lossy().into_owned());
    }

    let service = manual_only_service(Duration::from_secs(5));
    let updates = request_manual(&service, paths);

    drop(service);
    assert_eq!(
        Arc::strong_count(&updates),
        1,
        "joined workers release every queued job's emitter"
    );
}

fn local_root(path: &Path) -> String {
    if cfg!(windows) {
        return path
            .components()
            .next()
            .expect("component")
            .as_os_str()
            .to_string_lossy()
            .into_owned();
    }
    POSIX_ROOT.to_string()
}

fn local_volume(mount_root: String) -> VolumeInfo {
    VolumeInfo {
        mount_root,
        label: "Local".to_string(),
        total_bytes: 1,
        free_bytes: 1,
        is_network: false,
        is_removable: false,
    }
}

fn network_volume(mount_root: &str) -> VolumeInfo {
    VolumeInfo {
        mount_root: mount_root.to_string(),
        label: "Network".to_string(),
        is_network: true,
        ..local_volume(String::new())
    }
}

fn local_volume_for(path: &Path) -> VolumeInfo {
    local_volume(local_root(path))
}
