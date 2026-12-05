use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;

use axopane_lib::size::scheduler::{MAX_SIZE_METADATA_ENTRIES, ScheduledJob, SizeScheduler};

fn token() -> Arc<AtomicBool> {
    Arc::new(AtomicBool::new(false))
}

fn scheduled_job<Payload>(path: &str, payload: Payload) -> ScheduledJob<Payload> {
    ScheduledJob {
        path: path.to_string(),
        cancelled: token(),
        payload,
    }
}

#[test]
fn duplicate_requests_coalesce_and_cancel_removes_queued_work() {
    let scheduler = SizeScheduler::new(4);
    assert!(scheduler.schedule(scheduled_job("/tmp/a", 1_u8)));
    assert!(!scheduler.schedule(scheduled_job("/tmp/a", 2_u8)));
    assert_eq!(scheduler.pending_len(), 1);
    assert!(scheduler.cancel("/tmp/a"));
    assert_eq!(scheduler.pending_len(), 0);
    scheduler.shutdown();
    assert!(scheduler.next().is_none());
}

#[test]
fn cancel_many_removes_only_the_requested_queued_jobs() {
    let scheduler = SizeScheduler::new(4);
    assert!(scheduler.schedule(scheduled_job("/tmp/alpha", 1_u8)));
    assert!(scheduler.schedule(scheduled_job("/tmp/beta", 2_u8)));
    assert!(scheduler.schedule(scheduled_job("/tmp/gamma", 3_u8)));

    assert_eq!(
        scheduler.cancel_many(&[
            "/tmp/alpha".to_string(),
            "/tmp/missing".to_string(),
            "/tmp/gamma".to_string(),
        ]),
        2
    );
    assert_eq!(scheduler.pending_len(), 1);

    let remaining = scheduler.next().expect("the untouched job remains queued");
    assert_eq!(remaining.path, "/tmp/beta");
    assert_eq!(remaining.payload, 2);
    scheduler.complete(&remaining.path, &remaining.cancelled);
    scheduler.shutdown();
}

#[test]
fn completed_job_is_removed_only_by_its_own_cancellation_token() {
    let scheduler = SizeScheduler::new(2);
    let cancel = token();
    assert!(scheduler.schedule(ScheduledJob {
        path: "/tmp/a".to_string(),
        cancelled: Arc::clone(&cancel),
        payload: 1_u8,
    }));
    let job = scheduler.next().expect("job");
    assert!(Arc::ptr_eq(&job.cancelled, &cancel));
    scheduler.complete(&job.path, &cancel);
    assert_eq!(scheduler.pending_len(), 0);
    const { assert!(MAX_SIZE_METADATA_ENTRIES >= 10_000) };
    scheduler.shutdown();
}

#[test]
fn complete_with_a_mismatched_token_does_not_remove_the_entry() {
    let scheduler = SizeScheduler::new(2);
    let real_cancel = token();
    assert!(scheduler.schedule(ScheduledJob {
        path: "/tmp/a".to_string(),
        cancelled: Arc::clone(&real_cancel),
        payload: 1_u8,
    }));

    let impostor_cancel = token();
    scheduler.complete("/tmp/a", &impostor_cancel);
    assert_eq!(
        scheduler.pending_len(),
        1,
        "a mismatched token must not be able to remove another job's entry"
    );

    scheduler.complete("/tmp/a", &real_cancel);
    assert_eq!(scheduler.pending_len(), 0);
    scheduler.shutdown();
}

#[test]
fn non_clone_payload_travels_through_the_queue_by_move() {
    let scheduler: SizeScheduler<Box<dyn FnOnce() -> u64 + Send>> = SizeScheduler::new(4);
    assert!(scheduler.schedule(scheduled_job("/tmp/a", Box::new(|| 42))));
    let job = scheduler.next().expect("job");
    assert_eq!((job.payload)(), 42);
    scheduler.complete(&job.path, &job.cancelled);
    scheduler.shutdown();
}

#[test]
fn claimed_but_not_yet_completed_job_still_blocks_a_duplicate_schedule() {
    let scheduler = SizeScheduler::new(4);
    let first_cancel = token();
    assert!(scheduler.schedule(ScheduledJob {
        path: "/tmp/a".to_string(),
        cancelled: Arc::clone(&first_cancel),
        payload: 1_u8,
    }));
    let job = scheduler.next().expect("job claimed");
    assert!(!scheduler.schedule(scheduled_job("/tmp/a", 2_u8)));
    assert_eq!(scheduler.pending_len(), 1);
    scheduler.complete(&job.path, &first_cancel);
    assert_eq!(scheduler.pending_len(), 0);
    assert!(scheduler.schedule(scheduled_job("/tmp/a", 3_u8)));
    scheduler.shutdown();
}

#[test]
fn a_queued_payload_is_claimed_by_exactly_one_caller() {
    let scheduler = Arc::new(SizeScheduler::new(4));
    assert!(scheduler.schedule(scheduled_job("/tmp/a", 7_u8)));

    let claims = Arc::new(AtomicUsize::new(0));
    let handles: Vec<_> = (0..4)
        .map(|_| {
            let scheduler = Arc::clone(&scheduler);
            let claims = Arc::clone(&claims);
            thread::spawn(move || {
                let claimed = scheduler.claim("/tmp/a").is_some();
                claims.fetch_add(usize::from(claimed), Ordering::SeqCst);
            })
        })
        .collect();
    for handle in handles {
        handle.join().expect("worker thread");
    }

    assert_eq!(claims.load(Ordering::SeqCst), 1);
    scheduler.shutdown();
}
