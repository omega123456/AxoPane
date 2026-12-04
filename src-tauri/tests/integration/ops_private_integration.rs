include!("../../src/ops/mod.rs");

use crate::resource_coordinator;

#[path = "ops_single_file_progress_throttle_integration.rs"]
pub mod ops_single_file_progress_throttle_integration;

#[cfg(test)]
mod tests {
    use super::archive::*;
    use super::conflict::*;
    use super::copy::*;
    use super::execution::*;
    use super::progress::*;
    use super::scheduler::*;
    use super::service::*;
    use super::*;
    use std::collections::{HashMap, HashSet, VecDeque};
    use std::io::Cursor;
    use std::path::{Path, PathBuf};
    use std::sync::Condvar;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};
    use tempfile::tempdir;
    use zip::ZipArchive;

    use crate::common::wait::{WAIT_TIMEOUT, wait_until};

    fn item(path: &Path, size_bytes: u64) -> OpItem {
        OpItem {
            source_path: path.to_string_lossy().into_owned(),
            name: path
                .file_name()
                .expect("file name")
                .to_string_lossy()
                .into_owned(),
            size_bytes,
        }
    }

    fn operation_state(status: OpStatus, volumes: &[&str]) -> OpState {
        OpState {
            id: "op-1".to_string(),
            kind: OpKind::Copy,
            destination_dir: PathBuf::from("dest"),
            items: vec![OpItem {
                source_path: "/tmp/source.txt".to_string(),
                name: "source.txt".to_string(),
                size_bytes: 0,
            }],
            volumes: volumes.iter().map(|value| (*value).to_string()).collect(),
            status,
            total_items: 1,
            total_bytes: 0,
            cancel: Arc::new(AtomicBool::new(false)),
            pause: Arc::new(AtomicBool::new(false)),
            skip: Arc::new(AtomicBool::new(false)),
            runtime: OpRuntime {
                completed_items: 0,
                copied_bytes: 0,
                bytes_per_second: 0,
                eta_seconds: None,
                sample_count: 0,
                rate_sample: None,
                current_file: CurrentFileProgress {
                    name: None,
                    copied: 0,
                    total: 0,
                },
                error_message: None,
                completed_at: None,
                conflict: None,
                conflict_resolution: None,
                apply_to_all: None,
                rename_to: None,
            },
        }
    }

    type OpCtx = (
        Arc<Mutex<OpState>>,
        Arc<Condvar>,
        Arc<Mutex<Vec<OpProgress>>>,
        WorkerContext<'static>,
    );

    fn make_context(state: OpState) -> OpCtx {
        let shared_operation = Arc::new(Mutex::new(state));
        let resolver = Arc::new(Condvar::new());
        let progress_log = Arc::new(Mutex::new(Vec::<OpProgress>::new()));
        let progress_for_emitter = progress_log.clone();
        let progress: Option<Arc<dyn Fn(OpProgress) + Send + Sync>> =
            Some(Arc::new(move |progress| {
                progress_for_emitter
                    .lock()
                    .expect("progress log lock")
                    .push(progress);
            }));
        let instant_now: Arc<dyn Fn() -> Instant + Send + Sync> = Arc::new(Instant::now);

        let shared_operation_ref = Box::leak(Box::new(shared_operation.clone()));
        let resolver_ref = Box::leak(Box::new(resolver.clone()));
        let progress_ref = Box::leak(Box::new(progress));
        let instant_now_ref = Box::leak(Box::new(instant_now));

        let context = WorkerContext {
            shared_operation: shared_operation_ref,
            resolver: resolver_ref,
            progress: progress_ref,
            start: Instant::now() - Duration::from_secs(1),
            rate_window: Duration::ZERO,
            instant_now: instant_now_ref,
        };

        (shared_operation, resolver, progress_log, context)
    }

    /// Like [`make_context`], but the injected clock advances by `step` on every
    /// call instead of tracking real wall-clock time. Phase 1's
    /// `TransferThrottle` (shared by `compress_item_with_progress` /
    /// `extract_item_with_progress`) now gates every intra-member progress
    /// emission on `PROGRESS_EMIT_INTERVAL` elapsing since the last emission;
    /// with a real clock a small/fast fixture never crosses that interval, so
    /// tests that need to observe at least one intra-member snapshot (rather
    /// than only the unconditional per-item completion snapshot) must use a
    /// clock that always advances past the interval between calls.
    fn make_ctx_with_ever_advancing_clock(state: OpState, step: Duration) -> OpCtx {
        let now = Arc::new(Mutex::new(Instant::now()));
        let now_for_closure = now.clone();
        let instant_now: Arc<dyn Fn() -> Instant + Send + Sync> = Arc::new(move || {
            let mut guard = now_for_closure.lock().expect("clock lock");
            *guard += step;
            *guard
        });

        let shared_operation = Arc::new(Mutex::new(state));
        let resolver = Arc::new(Condvar::new());
        let progress_log = Arc::new(Mutex::new(Vec::<OpProgress>::new()));
        let progress_for_emitter = progress_log.clone();
        let progress: Option<Arc<dyn Fn(OpProgress) + Send + Sync>> =
            Some(Arc::new(move |progress| {
                progress_for_emitter
                    .lock()
                    .expect("progress log lock")
                    .push(progress);
            }));

        let shared_operation_ref = Box::leak(Box::new(shared_operation.clone()));
        let resolver_ref = Box::leak(Box::new(resolver.clone()));
        let progress_ref = Box::leak(Box::new(progress));
        let instant_now_ref = Box::leak(Box::new(instant_now));

        let context = WorkerContext {
            shared_operation: shared_operation_ref,
            resolver: resolver_ref,
            progress: progress_ref,
            start: Instant::now() - Duration::from_secs(1),
            rate_window: Duration::ZERO,
            instant_now: instant_now_ref,
        };

        (shared_operation, resolver, progress_log, context)
    }

    #[test]
    fn archive_helpers_round_trip_wrapper_archives_and_progress() {
        let fixture = tempdir().expect("temp dir");
        let source_dir = fixture.path().join("payload");
        std::fs::create_dir_all(source_dir.join("nested")).expect("source tree");
        std::fs::write(source_dir.join("nested").join("inside.txt"), b"payload")
            .expect("source file");

        let archive_path = fixture.path().join("archives").join("payload.zip");
        let extract_root = fixture.path().join("extract");
        let source_item = item(&source_dir, 0);
        let archive_item = item(&archive_path, 0);
        // Phase 1 throttles intra-member compress/extract progress
        // (`TransferThrottle`, 90ms interval): a clock that always advances
        // past the interval between calls guarantees at least one emission
        // still carries the 7-byte file's `current_file_total_bytes`, rather
        // than racing a real (fast) clock that never crosses the interval.
        let (_shared_operation, _resolver, progress_log, context) =
            make_ctx_with_ever_advancing_clock(
                operation_state(OpStatus::Active, &["/"]),
                Duration::from_millis(100),
            );

        let compress_paths = native_paths(&source_dir, &archive_path);
        compress_item_with_progress(compress_paths, &source_item, &context).expect("compress");
        assert!(archive_path.exists());
        assert!(is_zip_archive_path(&archive_path));
        assert_eq!(archive_stem_for_item(&archive_path), "payload");
        assert_eq!(archive_root_name(&source_dir), PathBuf::from("payload"));
        assert_eq!(zip_uncompressed_size(&archive_path).expect("zip size"), 7);

        let file = std::fs::File::open(&archive_path).expect("archive open");
        let mut archive = ZipArchive::new(file).expect("zip archive");
        assert_eq!(
            detect_redundant_wrapper_root(&mut archive, "payload").expect("wrapper root"),
            Some("payload".to_string())
        );
        assert_eq!(
            strip_wrapper_root(Path::new("payload/nested/inside.txt"), Some("payload")),
            Path::new("nested/inside.txt")
        );

        let extract_paths = native_paths(&archive_path, &extract_root);
        extract_item_with_progress(extract_paths, &archive_item, &context).expect("extract");
        assert_eq!(
            std::fs::read(
                extract_root
                    .join("payload")
                    .join("nested")
                    .join("inside.txt")
            )
            .expect("extracted file"),
            b"payload"
        );

        let next_extract_dir = unique_archive_directory_path(&extract_root, "payload");
        assert_eq!(
            next_extract_dir.file_name().expect("file name"),
            "payload (1)"
        );

        let progress = progress_log.lock().expect("progress log lock");
        assert!(!progress.is_empty());
        assert!(
            progress
                .iter()
                .any(|entry| entry.current_file_total_bytes == 7)
        );
    }

    #[test]
    fn archive_helpers_reject_invalid_inputs_and_empty_paths() {
        let fixture = tempdir().expect("temp dir");
        let source_file = fixture.path().join("plain.txt");
        std::fs::write(&source_file, b"plain").expect("plain file");
        let existing_archive = fixture.path().join("existing.zip");
        std::fs::write(&existing_archive, b"not zip").expect("existing archive");
        let destination_file = fixture.path().join("destination.txt");
        std::fs::write(&destination_file, b"x").expect("destination file");

        let bad_archive_item = item(&source_file, 0);
        let (_shared_operation, _resolver, _progress_log, context) =
            make_context(operation_state(OpStatus::Active, &["/"]));

        assert!(
            compress_item_with_progress(
                native_paths(&source_file, &fixture.path().join("output.bin")),
                &bad_archive_item,
                &context,
            )
            .expect_err("invalid extension")
            .contains(".zip")
        );
        assert!(
            compress_item_with_progress(
                native_paths(
                    &fixture.path().join("missing"),
                    &fixture.path().join("missing.zip")
                ),
                &bad_archive_item,
                &context,
            )
            .expect_err("missing source")
            .contains("does not exist")
        );
        assert!(
            compress_item_with_progress(
                native_paths(&source_file, &existing_archive),
                &bad_archive_item,
                &context,
            )
            .expect_err("existing archive")
            .contains("already exists")
        );

        assert!(
            extract_item_with_progress(
                native_paths(&source_file, &destination_file),
                &bad_archive_item,
                &context,
            )
            .expect_err("extract destination file")
            .contains("not a folder")
        );
        assert!(
            to_zip_path(Path::new(""))
                .expect_err("empty zip path")
                .contains("empty")
        );
        assert_eq!(archive_stem_for_item(Path::new("")), "Archive");
        assert_eq!(archive_root_name(Path::new("")), PathBuf::from("Archive"));
    }

    #[test]
    fn scheduler_helpers_collect_ready_ops_and_auto_remove_terminal_entries() {
        let operation_a = Arc::new(Mutex::new(operation_state(OpStatus::Pending, &["alpha"])));
        let mut operation_b_state = operation_state(OpStatus::Pending, &["beta"]);
        operation_b_state.id = "op-2".to_string();
        let operation_b = Arc::new(Mutex::new(operation_b_state));
        let mut operation_c_state = operation_state(OpStatus::Completed, &["gamma"]);
        operation_c_state.id = "op-3".to_string();
        let operation_c = Arc::new(Mutex::new(operation_c_state));

        let inner = Arc::new(Mutex::new(Inner {
            ops: HashMap::from([
                ("op-1".to_string(), operation_a.clone()),
                ("op-2".to_string(), operation_b.clone()),
                ("op-3".to_string(), operation_c.clone()),
            ]),
            signals: HashMap::from([
                ("op-1".to_string(), Arc::new(Condvar::new())),
                ("op-2".to_string(), Arc::new(Condvar::new())),
                ("op-3".to_string(), Arc::new(Condvar::new())),
            ]),
            order: VecDeque::from(["op-1".to_string(), "op-2".to_string(), "op-3".to_string()]),
            busy_volumes: HashSet::from(["alpha".to_string()]),
            workers: Vec::new(),
        }));

        let ready = collect_startable(&inner);
        assert_eq!(ready, vec!["op-2".to_string()]);

        let removed_ids = Arc::new(Mutex::new(Vec::<String>::new()));
        let removed_ids_for_emitter = removed_ids.clone();
        schedule_auto_remove(
            "op-3",
            &inner,
            AutoRemoval {
                removed: Some(Arc::new(move |id| {
                    removed_ids_for_emitter
                        .lock()
                        .expect("removed ids lock")
                        .push(id);
                })),
                retention: Duration::from_millis(10),
            },
        );
        wait_until(WAIT_TIMEOUT, "op-3 to be auto-removed", || {
            !removed_ids.lock().expect("removed ids lock").is_empty()
        });

        let guard = inner.lock().expect("ops lock");
        assert!(!guard.ops.contains_key("op-3"));
        assert!(!guard.signals.contains_key("op-3"));
        assert!(!guard.order.contains(&"op-3".to_string()));
        drop(guard);
        assert_eq!(
            removed_ids.lock().expect("removed ids lock").as_slice(),
            ["op-3"]
        );
    }

    #[test]
    fn progress_helpers_update_state_and_cancelled_copies_short_circuit() {
        let (shared_operation, resolver, progress_log, context) =
            make_context(operation_state(OpStatus::Active, &["/"]));

        add_discovered_total(&context, 12, None);
        begin_file_progress(
            &context,
            FileProgressStart {
                source: Path::new("/tmp/example.txt"),
                total_bytes: 12,
            },
            None,
        );
        report_chunk_progress(&context, 5, None);
        count_skipped_bytes(&context, 2);
        finish_file_progress(&context, None);
        let tracked_item = { context.shared_operation.lock().expect("op lock").items[0].clone() };
        advance_item(&context, &tracked_item);

        {
            let mut state = shared_operation.lock().expect("op lock");
            refresh_rate_locked_with_now(
                &mut state,
                RateClock {
                    start: Instant::now() - Duration::from_secs(3),
                    rate_window: Duration::ZERO,
                    now: Instant::now(),
                },
            );
            state.pause.store(true, Ordering::Relaxed);
            state.cancel.store(true, Ordering::Relaxed);
        }
        wait_while_paused(&shared_operation, &resolver);

        let mut reader = Cursor::new(b"cancelled".to_vec());
        let mut writer = Cursor::new(Vec::<u8>::new());
        copy_reader_with_progress(
            &mut reader,
            &mut writer,
            ChunkReporter {
                context: &context,
                throttle: None,
            },
        )
        .expect("cancelled copy");

        let state = shared_operation.lock().expect("op lock");
        assert_eq!(state.total_bytes, 12);
        assert_eq!(state.runtime.completed_items, 1);
        assert_eq!(state.runtime.copied_bytes, 7);
        assert!(state.runtime.sample_count > 0);
        drop(state);

        let emitted = progress_log.lock().expect("progress log lock");
        assert!(!emitted.is_empty());
        assert!(writer.into_inner().is_empty());
    }

    #[test]
    fn resolve_or_park_returns_none_when_cancelled_while_waiting() {
        let fixture = tempdir().expect("temp dir");
        let target = fixture.path().join("target.txt");
        std::fs::write(&target, b"existing").expect("target");

        let (shared_operation, resolver, progress_log, context) =
            make_context(operation_state(OpStatus::Active, &["/"]));
        let cancel_arc = shared_operation.clone();
        let resolver_for_thread = resolver.clone();
        std::thread::spawn(move || {
            wait_until(
                WAIT_TIMEOUT,
                "the operation to park on its conflict",
                || cancel_arc.lock().expect("op lock").status == OpStatus::Conflict,
            );
            cancel_arc
                .lock()
                .expect("op lock")
                .cancel
                .store(true, Ordering::Relaxed);
            resolver_for_thread.notify_all();
        });

        let item = OpItem {
            source_path: fixture
                .path()
                .join("source.txt")
                .to_string_lossy()
                .into_owned(),
            name: "target.txt".to_string(),
            size_bytes: 8,
        };
        let candidate = ConflictCandidate {
            item: &item,
            target: &target,
        };
        let resolution = resolve_or_park(&context, candidate, &None);

        assert!(resolution.is_none());
        let state = shared_operation.lock().expect("op lock");
        assert_eq!(state.status, OpStatus::Conflict);
        assert!(state.runtime.conflict.is_some());
        drop(state);
        assert!(!progress_log.lock().expect("progress log lock").is_empty());
    }

    #[test]
    fn process_item_rejects_moving_a_directory_into_its_own_descendant() {
        let fixture = tempdir().expect("temp dir");
        let source = fixture.path().join("tree");
        let nested_dest = source.join("nested");
        std::fs::create_dir_all(&nested_dest).expect("nested");
        std::fs::write(source.join("top.txt"), b"top").expect("top");

        let mut state = operation_state(OpStatus::Active, &["/"]);
        state.kind = OpKind::Move;
        state.destination_dir = nested_dest.clone();
        state.items = vec![item(&source, 3)];
        let (shared_operation, _resolver, _progress_log, context) = make_context(state);

        process_item(&context, &item(&source, 3), &None);

        let state = shared_operation.lock().expect("op lock");
        assert!(
            state
                .runtime
                .error_message
                .as_deref()
                .is_some_and(|message| message.contains("Cannot move"))
        );
        drop(state);
        assert!(!nested_dest.join("tree").exists());
    }

    #[test]
    fn process_item_covers_delete_compress_and_extract_paths() {
        let fixture = tempdir().expect("temp dir");

        let delete_source = fixture.path().join("delete.txt");
        std::fs::write(&delete_source, b"delete").expect("delete source");
        let mut delete_state = operation_state(OpStatus::Active, &["/"]);
        delete_state.kind = OpKind::Delete;
        delete_state.items = vec![item(&delete_source, 6)];
        let (delete_arc, _resolver, _progress_log, delete_context) = make_context(delete_state);
        process_item(&delete_context, &item(&delete_source, 6), &None);
        assert!(!delete_source.exists());
        assert_eq!(
            delete_arc.lock().expect("op lock").runtime.completed_items,
            1
        );

        let source_dir = fixture.path().join("payload");
        std::fs::create_dir_all(&source_dir).expect("source dir");
        std::fs::write(source_dir.join("inside.txt"), b"payload").expect("source file");
        let archive_path = fixture.path().join("archive.zip");
        let mut compress_state = operation_state(OpStatus::Active, &["/"]);
        compress_state.kind = OpKind::Compress;
        compress_state.destination_dir = archive_path.clone();
        compress_state.items = vec![item(&source_dir, 0)];
        let (compress_arc, _resolver, _progress_log, compress_context) =
            make_context(compress_state);
        process_item(&compress_context, &item(&source_dir, 0), &None);
        assert!(archive_path.exists());
        assert_eq!(
            compress_arc
                .lock()
                .expect("op lock")
                .runtime
                .completed_items,
            1
        );

        let extract_root = fixture.path().join("extract");
        let mut extract_state = operation_state(OpStatus::Active, &["/"]);
        extract_state.kind = OpKind::Extract;
        extract_state.destination_dir = extract_root.clone();
        extract_state.items = vec![item(&archive_path, 0)];
        let (extract_arc, _resolver, _progress_log, extract_context) = make_context(extract_state);
        process_item(&extract_context, &item(&archive_path, 0), &None);
        assert_eq!(
            std::fs::read(
                extract_root
                    .join("archive")
                    .join("payload")
                    .join("inside.txt")
            )
            .expect("extract"),
            b"payload"
        );
        assert_eq!(
            extract_arc.lock().expect("op lock").runtime.completed_items,
            1
        );
    }

    #[test]
    fn run_operation_marks_success_failure_and_cancelled_terminal_states() {
        let fixture = tempdir().expect("temp dir");

        let delete_source = fixture.path().join("done.txt");
        std::fs::write(&delete_source, b"done").expect("done source");
        let mut completed_state = operation_state(OpStatus::Pending, &["alpha"]);
        completed_state.kind = OpKind::Delete;
        completed_state.items = vec![item(&delete_source, 4)];
        completed_state.total_bytes = 4;
        let completed_operation = Arc::new(Mutex::new(completed_state));

        let missing_source = fixture.path().join("missing.txt");
        let mut failed_state = operation_state(OpStatus::Pending, &["beta"]);
        failed_state.items = vec![item(&missing_source, 5)];
        let failed_operation = Arc::new(Mutex::new(failed_state));

        let cancelled_source = fixture.path().join("cancelled.txt");
        std::fs::write(&cancelled_source, b"cancelled").expect("cancelled source");
        let mut cancelled_state = operation_state(OpStatus::Pending, &["gamma"]);
        cancelled_state.kind = OpKind::Delete;
        cancelled_state.items = vec![item(&cancelled_source, 9)];
        cancelled_state.cancel.store(true, Ordering::Relaxed);
        let cancelled_operation = Arc::new(Mutex::new(cancelled_state));

        let inner = Arc::new(Mutex::new(Inner {
            ops: HashMap::from([
                ("op-1".to_string(), completed_operation.clone()),
                ("op-2".to_string(), failed_operation.clone()),
                ("op-3".to_string(), cancelled_operation.clone()),
            ]),
            signals: HashMap::from([
                ("op-1".to_string(), Arc::new(Condvar::new())),
                ("op-2".to_string(), Arc::new(Condvar::new())),
                ("op-3".to_string(), Arc::new(Condvar::new())),
            ]),
            order: VecDeque::from(["op-1".to_string(), "op-2".to_string(), "op-3".to_string()]),
            busy_volumes: HashSet::new(),
            workers: Vec::new(),
        }));
        let runtime = WorkerRuntime {
            progress: None,
            conflict: None,
            removed: None,
            retention: Duration::from_millis(5),
            rate_window: Duration::ZERO,
            instant_now: Arc::new(Instant::now),
            coordinator: Arc::new(resource_coordinator::ResourceCoordinator::new()),
        };

        run_operation("op-1".to_string(), &inner, &runtime);
        run_operation("op-2".to_string(), &inner, &runtime);
        run_operation("op-3".to_string(), &inner, &runtime);

        let completed = completed_operation.lock().expect("completed lock");
        assert_eq!(completed.status, OpStatus::Completed);
        drop(completed);

        let failed = failed_operation.lock().expect("failed lock");
        assert_eq!(failed.status, OpStatus::Failed);
        assert!(failed.runtime.error_message.is_some());
        drop(failed);

        let cancelled = cancelled_operation.lock().expect("cancelled lock");
        assert_eq!(cancelled.status, OpStatus::Cancelled);
    }

    #[test]
    fn release_and_reschedule_dispatches_pending_work_and_removes_terminal_ops() {
        let fixture = tempdir().expect("temp dir");
        let completed_file = fixture.path().join("completed.txt");
        let pending_file = fixture.path().join("pending.txt");
        std::fs::write(&completed_file, b"done").expect("completed");
        std::fs::write(&pending_file, b"wait").expect("pending");

        let mut completed_state = operation_state(OpStatus::Completed, &["alpha"]);
        completed_state.kind = OpKind::Delete;
        completed_state.items = vec![item(&completed_file, 4)];
        let mut pending_state = operation_state(OpStatus::Pending, &["beta"]);
        pending_state.kind = OpKind::Delete;
        pending_state.items = vec![item(&pending_file, 4)];
        pending_state.id = "op-2".to_string();

        let completed_operation = Arc::new(Mutex::new(completed_state));
        let pending_operation = Arc::new(Mutex::new(pending_state));
        let removed = Arc::new(Mutex::new(Vec::<String>::new()));
        let removed_for_emitter = removed.clone();

        let inner = Arc::new(Mutex::new(Inner {
            ops: HashMap::from([
                ("op-1".to_string(), completed_operation),
                ("op-2".to_string(), pending_operation.clone()),
            ]),
            signals: HashMap::from([
                ("op-1".to_string(), Arc::new(Condvar::new())),
                ("op-2".to_string(), Arc::new(Condvar::new())),
            ]),
            order: VecDeque::from(["op-1".to_string(), "op-2".to_string()]),
            busy_volumes: HashSet::from(["alpha".to_string()]),
            workers: Vec::new(),
        }));
        let runtime = WorkerRuntime {
            progress: None,
            conflict: None,
            removed: Some(Arc::new(move |id| {
                removed_for_emitter.lock().expect("removed lock").push(id);
            })),
            retention: Duration::from_millis(10),
            rate_window: Duration::ZERO,
            instant_now: Arc::new(Instant::now),
            coordinator: Arc::new(resource_coordinator::ResourceCoordinator::new()),
        };

        release_and_reschedule("op-1", &inner, &runtime);
        wait_until(WAIT_TIMEOUT, "op-2 to run", || {
            pending_operation.lock().expect("pending lock").status == OpStatus::Completed
        });
        wait_until(WAIT_TIMEOUT, "op-1 to be removed", || {
            !removed.lock().expect("removed lock").is_empty()
        });

        assert!(!pending_file.exists());
        assert_eq!(
            pending_operation.lock().expect("pending lock").status,
            OpStatus::Completed
        );
        assert!(
            removed
                .lock()
                .expect("removed lock")
                .iter()
                .any(|id| id == "op-1")
        );
    }

    struct DeleteSpec<'spec> {
        id: &'spec str,
        status: OpStatus,
        volume: &'spec str,
        file: &'spec Path,
    }

    fn native_paths<'path>(source: &'path Path, target: &'path Path) -> NativeItemPaths<'path> {
        NativeItemPaths { source, target }
    }

    fn delete_state(spec: DeleteSpec<'_>) -> OpState {
        let mut state = operation_state(spec.status, &[spec.volume]);
        state.kind = OpKind::Delete;
        state.items = vec![item(spec.file, 4)];
        state.id = spec.id.to_string();
        state
    }

    fn inner_with_completed_then_pending(
        completed_operation: Arc<Mutex<OpState>>,
        pending_operation: Arc<Mutex<OpState>>,
        legacy_busy_volume: &str,
    ) -> Arc<Mutex<Inner>> {
        Arc::new(Mutex::new(Inner {
            ops: HashMap::from([
                ("op-1".to_string(), completed_operation),
                ("op-2".to_string(), pending_operation),
            ]),
            signals: HashMap::from([
                ("op-1".to_string(), Arc::new(Condvar::new())),
                ("op-2".to_string(), Arc::new(Condvar::new())),
            ]),
            order: VecDeque::from(["op-1".to_string(), "op-2".to_string()]),
            busy_volumes: HashSet::from([legacy_busy_volume.to_string()]),
            workers: Vec::new(),
        }))
    }

    fn quiet_runtime(
        coordinator: &Arc<resource_coordinator::ResourceCoordinator>,
    ) -> WorkerRuntime {
        WorkerRuntime {
            progress: None,
            conflict: None,
            removed: None,
            retention: Duration::from_millis(10),
            rate_window: Duration::ZERO,
            instant_now: Arc::new(Instant::now),
            coordinator: Arc::clone(coordinator),
        }
    }

    fn wait_while_pending(operation: &Arc<Mutex<OpState>>) {
        wait_until(WAIT_TIMEOUT, "the pending operation to start", || {
            operation.lock().expect("pending lock").status != OpStatus::Pending
        });
    }

    #[test]
    fn release_and_reschedule_admits_rescheduled_work_through_the_resource_coordinator() {
        let fixture = tempdir().expect("temp dir");
        let completed_file = fixture.path().join("completed.txt");
        let pending_file = fixture.path().join("pending.txt");
        std::fs::write(&completed_file, b"done").expect("completed");
        std::fs::write(&pending_file, b"wait").expect("pending");

        let completed_operation = Arc::new(Mutex::new(delete_state(DeleteSpec {
            id: "op-1",
            status: OpStatus::Completed,
            volume: "alpha",
            file: &completed_file,
        })));
        let pending_operation = Arc::new(Mutex::new(delete_state(DeleteSpec {
            id: "op-2",
            status: OpStatus::Pending,
            volume: "beta",
            file: &pending_file,
        })));
        let inner = inner_with_completed_then_pending(
            completed_operation,
            pending_operation.clone(),
            "alpha",
        );
        let coordinator = Arc::new(resource_coordinator::ResourceCoordinator::new());
        let runtime = quiet_runtime(&coordinator);

        let unrelated_hold_on_beta = coordinator
            .submit(resource_coordinator::JobSpec::new(
                [resource_coordinator::JobClass::Throughput],
                ["beta".to_string()],
            ))
            .expect("holder granted");

        release_and_reschedule("op-1", &inner, &runtime);

        wait_until(
            WAIT_TIMEOUT,
            "op-2 to queue for coordinator admission",
            || coordinator.pending_len() == 1,
        );
        assert_eq!(
            pending_operation.lock().expect("pending lock").status,
            OpStatus::Pending,
            "op-2 must stay pending while its resource's coordinator slot is held, \
             even though it is not in the legacy busy_volumes set"
        );
        assert!(
            pending_file.exists(),
            "op-2 must not have run while admission was denied"
        );

        drop(unrelated_hold_on_beta);
        wait_while_pending(&pending_operation);
        assert_eq!(
            pending_operation.lock().expect("pending lock").status,
            OpStatus::Completed,
            "op-2 must run once the coordinator admits it"
        );
        assert!(!pending_file.exists());
    }
}
