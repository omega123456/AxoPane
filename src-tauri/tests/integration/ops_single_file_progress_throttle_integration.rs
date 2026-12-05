#[cfg(test)]
mod tests {
    use super::super::archive::*;
    use super::super::execution::*;
    use super::super::progress::*;
    use super::super::*;
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};
    use std::sync::Arc;
    use std::sync::atomic::AtomicBool;
    use std::time::Duration;
    use tempfile::tempdir;

    use crate::common::ops::{ControllableClock, controllable_clock, real_clock};

    crate::common::ops::worker_harness!();

    const SAMPLE_ROOT: &str = "/tmp";

    fn sample_path(name: &str) -> PathBuf {
        Path::new(SAMPLE_ROOT).join(name)
    }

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

    fn operation_state_with_items(status: OpStatus, items: Vec<OpItem>) -> OpState {
        let total_items = u64::try_from(items.len()).expect("items len fits u64");
        OpState {
            id: "op-1".to_string(),
            kind: OpKind::Copy,
            destination_dir: PathBuf::from("dest"),
            items,
            volumes: HashSet::from(["/".to_string()]),
            status,
            total_items,
            total_bytes: 0,
            cancel: Arc::new(AtomicBool::new(false)),
            pause: Arc::new(AtomicBool::new(false)),
            skip: Arc::new(AtomicBool::new(false)),
            runtime: OpRuntime::default(),
        }
    }

    #[test]
    fn op_progress_lists_item_names_within_the_preview_limit() {
        let items = vec![
            item(&sample_path("a.txt"), 1),
            item(&sample_path("b.txt"), 1),
            item(&sample_path("c.txt"), 1),
            item(&sample_path("d.txt"), 1),
        ];
        let state = operation_state_with_items(OpStatus::Active, items);
        let progress = state.progress();

        assert_eq!(
            progress.item_names,
            vec![
                "a.txt".to_string(),
                "b.txt".to_string(),
                "c.txt".to_string(),
                "d.txt".to_string()
            ]
        );
        assert_eq!(progress.total_items, 4);
    }

    #[test]
    fn op_progress_keeps_a_single_item_name_untouched() {
        let state =
            operation_state_with_items(OpStatus::Active, vec![item(&sample_path("solo.txt"), 1)]);
        let progress = state.progress();
        assert_eq!(progress.item_names, vec!["solo.txt".to_string()]);
        assert_eq!(progress.total_items, 1);
    }

    #[test]
    fn single_file_transfer_throttle_spaces_emissions_by_the_interval() {
        let ControllableClock {
            now: clock,
            clock: instant_now,
        } = controllable_clock();
        let base = *clock.lock().expect("clock lock");
        let big_file = sample_path("big.bin");
        let harness = WorkerHarness::recording(
            operation_state_with_items(OpStatus::Active, vec![item(&big_file, 30)]),
            instant_now,
        );
        let progress_log = &harness.progress_log;
        let context = harness.context();

        let mut throttle = TransferThrottle::new(base, PROGRESS_EMIT_INTERVAL);

        begin_file_progress(
            &context,
            FileProgressStart {
                source: &big_file,
                total_bytes: 30,
            },
            Some(&mut throttle),
        );
        assert!(
            progress_log.lock().expect("progress log lock").is_empty(),
            "begin at t=0 should be throttled"
        );

        *clock.lock().expect("clock lock") = base + Duration::from_millis(50);
        report_chunk_progress(&context, 10, Some(&mut throttle));
        assert!(
            progress_log.lock().expect("progress log lock").is_empty(),
            "chunk at t=50ms should still be throttled"
        );

        *clock.lock().expect("clock lock") = base + Duration::from_millis(100);
        report_chunk_progress(&context, 10, Some(&mut throttle));
        {
            let log = progress_log.lock().expect("progress log lock");
            assert_eq!(log.len(), 1, "chunk at t=100ms should emit exactly once");
        }

        *clock.lock().expect("clock lock") = base + Duration::from_millis(150);
        report_chunk_progress(&context, 10, Some(&mut throttle));
        assert_eq!(
            progress_log.lock().expect("progress log lock").len(),
            1,
            "chunk at t=150ms should still be throttled (only 50ms since last emit)"
        );

        *clock.lock().expect("clock lock") = base + Duration::from_millis(300);
        finish_file_progress(&context, Some(&mut throttle));
        assert_eq!(
            progress_log.lock().expect("progress log lock").len(),
            2,
            "finish at t=300ms should emit"
        );

        *clock.lock().expect("clock lock") = base + Duration::from_millis(301);
        let tracked_item = { context.shared_operation.lock().expect("op lock").items[0].clone() };
        advance_item(&context, &tracked_item);
        assert_eq!(
            progress_log.lock().expect("progress log lock").len(),
            3,
            "advance_item's terminal emission is never throttled"
        );
    }

    #[test]
    fn compress_shares_one_throttle_across_many_small_members() {
        let fixture = tempdir().expect("temp dir");
        let source_dir = fixture.path().join("payload");
        std::fs::create_dir_all(&source_dir).expect("source dir");
        const MEMBER_COUNT: usize = 6;
        for index in 0..MEMBER_COUNT {
            std::fs::write(source_dir.join(format!("member-{index}.txt")), b"x")
                .expect("member file");
        }

        let archive_path = fixture.path().join("payload.zip");
        let source_item = item(&source_dir, 0);
        let harness = WorkerHarness::recording(
            operation_state_with_items(OpStatus::Active, vec![source_item.clone()]),
            real_clock(),
        );
        let progress_log = &harness.progress_log;
        let context = harness.context();

        compress_item_with_progress(
            NativeItemPaths {
                source: &source_dir,
                target: &archive_path,
            },
            &source_item,
            &context,
        )
        .expect("compress many small members");

        assert!(archive_path.exists());
        let intra_member_events = progress_log.lock().expect("progress log lock").len();
        assert!(
            intra_member_events <= 1,
            "expected the shared throttle to bound intra-member events to at most 1 \
             for {MEMBER_COUNT} members, got {intra_member_events}"
        );
    }

    #[test]
    fn extract_shares_one_throttle_across_many_small_members() {
        let fixture = tempdir().expect("temp dir");
        let source_dir = fixture.path().join("payload");
        std::fs::create_dir_all(&source_dir).expect("source dir");
        const MEMBER_COUNT: usize = 6;
        for index in 0..MEMBER_COUNT {
            std::fs::write(source_dir.join(format!("member-{index}.txt")), b"x")
                .expect("member file");
        }

        let archive_path = fixture.path().join("payload.zip");
        let archive_item = item(&archive_path, 0);
        let compress_harness = WorkerHarness::recording(
            operation_state_with_items(OpStatus::Active, vec![item(&source_dir, 0)]),
            real_clock(),
        );
        let compress_context = compress_harness.context();
        compress_item_with_progress(
            NativeItemPaths {
                source: &source_dir,
                target: &archive_path,
            },
            &item(&source_dir, 0),
            &compress_context,
        )
        .expect("compress fixture archive");

        let extract_root = fixture.path().join("extract");
        let harness = WorkerHarness::recording(
            operation_state_with_items(OpStatus::Active, vec![archive_item.clone()]),
            real_clock(),
        );
        let progress_log = &harness.progress_log;
        let context = harness.context();

        extract_item_with_progress(
            NativeItemPaths {
                source: &archive_path,
                target: &extract_root,
            },
            &archive_item,
            &context,
        )
        .expect("extract many small members");

        let intra_member_events = progress_log.lock().expect("progress log lock").len();
        assert!(
            intra_member_events <= 1,
            "expected the shared throttle to bound intra-member events to at most 1 \
             for {MEMBER_COUNT} members, got {intra_member_events}"
        );
    }

    #[test]
    fn op_progress_preview_stays_bounded_for_large_selections() {
        let items: Vec<OpItem> = (0..500)
            .map(|index| OpItem {
                source_path: format!("/tmp/item-{index}.txt"),
                name: format!("item-{index}.txt"),
                size_bytes: 1,
            })
            .collect();
        let state = operation_state_with_items(OpStatus::Active, items);
        let progress = state.progress();
        assert_eq!(progress.item_names.len(), 24);
        assert_eq!(progress.total_items, 500);
    }
}
