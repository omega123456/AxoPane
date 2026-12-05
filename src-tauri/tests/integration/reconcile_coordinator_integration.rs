//! Phase 5 coverage for bounded watch compaction and lifecycle-safe focus
//! reconciliation. These tests use only in-memory channels and coordinator
//! permits, so they are deterministic on Windows and macOS.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axopane_lib::reconcile::{ReconcileCoordinator, ReconcileResource};
use axopane_lib::resource_coordinator::{JobClass, JobSpec, ResourceCoordinator};
use axopane_lib::watch::coordinator::{
    CompactedBatch, ControlMessage, MAX_PENDING_MUTATIONS_PER_WATCH, MutationKind, RawMutation,
    WatchCoordinator, WatchId,
};
use crossbeam_channel::{Receiver, bounded};

use crate::common::wait::wait_until;

const PROMPT: Duration = Duration::from_millis(800);
const BATCH_CAPACITY: usize = 4;
const FOCUS_VOLUME: &str = "focus-volume";

type Published = Arc<Mutex<Vec<u64>>>;

struct RecordingCoordinator {
    coordinator: WatchCoordinator,
    batches: Receiver<CompactedBatch>,
}

fn spawn_recording_coordinator() -> RecordingCoordinator {
    let (batches_sender, batches) = bounded(BATCH_CAPACITY);
    let coordinator = WatchCoordinator::spawn(Arc::new(move |batch| {
        batches_sender.send(batch).expect("test receives batch");
    }));
    RecordingCoordinator {
        coordinator,
        batches,
    }
}

fn focus_resource(resources: &Arc<ResourceCoordinator>, resource_key: &str) -> ReconcileResource {
    ReconcileResource {
        coordinator: Arc::clone(resources),
        resource_key: resource_key.to_string(),
    }
}

fn publish_into(published: &Published) -> impl Fn(u64) + Send + 'static {
    let published = Arc::clone(published);
    move |generation| published.lock().expect("published lock").push(generation)
}

#[test]
fn continuous_mutations_compact_to_one_bounded_dirty_resnapshot() {
    let RecordingCoordinator {
        coordinator,
        batches: batches_receiver,
    } = spawn_recording_coordinator();
    let raw = coordinator.raw_sender();
    let watch_id = WatchId(7);

    for index in 0..=MAX_PENDING_MUTATIONS_PER_WATCH {
        raw.push(RawMutation {
            watch_id,
            child_path: PathBuf::from(format!("/bounded/{index}")),
            kind: MutationKind::Changed,
        });
    }

    match batches_receiver
        .recv_timeout(PROMPT)
        .expect("dirty batch arrives")
    {
        CompactedBatch::Dirty {
            watch_id: actual, ..
        } => assert_eq!(actual, watch_id),
        other => panic!("expected dirty resnapshot, got {other:?}"),
    }
    coordinator.shutdown();
}

#[test]
fn priority_control_is_not_starved_by_raw_mutation_saturation() {
    let RecordingCoordinator {
        coordinator,
        batches: batches_receiver,
    } = spawn_recording_coordinator();
    let raw = coordinator.raw_sender();
    let watch_id = WatchId(8);

    for index in 0..5000 {
        raw.push(RawMutation {
            watch_id,
            child_path: PathBuf::from(format!("/storm/{index}")),
            kind: MutationKind::Changed,
        });
    }
    assert!(coordinator.send_control(ControlMessage::ForceResnapshot(watch_id)));

    wait_until(PROMPT, "a priority resnapshot under raw saturation", || {
        let next_batch = batches_receiver.try_recv();
        matches!(next_batch, Ok(CompactedBatch::Dirty { watch_id: actual, .. }) if actual == watch_id)
    });
    coordinator.shutdown();
}

#[test]
fn focus_requests_return_immediately_and_only_latest_generation_publishes() {
    let resources = Arc::new(ResourceCoordinator::new());
    let holds = (0..4)
        .map(|index| {
            resources
                .submit(JobSpec::new([JobClass::Latency], [format!("hold-{index}")]))
                .expect("hold admitted")
        })
        .collect::<Vec<_>>();
    let reconcile = Arc::new(ReconcileCoordinator::default());
    let published = Published::default();
    let first = reconcile.request_reconcile(
        focus_resource(&resources, FOCUS_VOLUME),
        publish_into(&published),
    );
    let second = reconcile.request_reconcile(
        focus_resource(&resources, FOCUS_VOLUME),
        publish_into(&published),
    );
    assert!(second > first);
    assert!(published.lock().expect("published lock").is_empty());

    drop(holds);
    wait_until(PROMPT, "the latest generation to publish", || {
        !published.lock().expect("published lock").is_empty()
    });
    assert_eq!(*published.lock().expect("published lock"), vec![second]);
    resources.shutdown();
}

#[test]
fn bump_generation_advances_per_target_and_is_current_tracks_the_latest() {
    let reconcile = ReconcileCoordinator::default();

    assert_eq!(reconcile.bump_generation("focus-tree"), 1);
    assert_eq!(reconcile.bump_generation("focus-tree"), 2);
    assert!(reconcile.is_current("focus-tree", 2));
    assert!(!reconcile.is_current("focus-tree", 1));

    // A distinct target coalesces independently and starts from its own zero.
    assert_eq!(reconcile.bump_generation("focus-volume"), 1);
    assert!(reconcile.is_current("focus-volume", 1));
    assert!(reconcile.is_current("focus-tree", 2));
}

#[test]
fn generation_for_tests_reports_the_reserved_test_targets_generation() {
    let reconcile = ReconcileCoordinator::default();
    assert_eq!(axopane_lib::reconcile::generation_for_tests(&reconcile), 0);
    reconcile.bump_generation("test");
    reconcile.bump_generation("test");
    assert_eq!(axopane_lib::reconcile::generation_for_tests(&reconcile), 2);
}

#[test]
fn distinct_focus_targets_each_run_when_requested_by_the_same_focus_event() {
    let resources = Arc::new(ResourceCoordinator::new());
    let reconcile = Arc::new(ReconcileCoordinator::default());
    let (published_sender, published_receiver) = bounded(2);

    for target in ["volume-registry", "watch-service"] {
        let published_sender = published_sender.clone();
        reconcile.request_reconcile(focus_resource(&resources, target), move |_| {
            published_sender.send(target).expect("test receives target");
        });
    }

    let mut published = vec![
        published_receiver
            .recv_timeout(PROMPT)
            .expect("first target runs"),
        published_receiver
            .recv_timeout(PROMPT)
            .expect("second target runs"),
    ];
    published.sort_unstable();
    assert_eq!(published, ["volume-registry", "watch-service"]);
    resources.shutdown();
}
