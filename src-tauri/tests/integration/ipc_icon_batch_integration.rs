use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::{IconStateEvent, RequestIconsRequest};

fn paths(count: usize) -> Vec<String> {
    (0..count)
        .map(|index| format!("/tmp/icon-{index}.bin"))
        .collect()
}

#[test]
fn request_icons_emits_no_batches_for_an_empty_request() {
    let batches = commands::request_icons(RequestIconsRequest { paths: paths(0) });
    assert!(batches.is_empty());
}

#[test]
fn request_icons_batches_a_small_request_into_a_single_flush() {
    let batches = commands::request_icons(RequestIconsRequest { paths: paths(5) });
    assert_eq!(
        batches.len(),
        1,
        "expected a single remainder flush, not one event per path"
    );
    assert_eq!(batches[0].len(), 5);
}

#[test]
fn request_icons_flushes_exactly_at_the_batch_boundary() {
    let batches = commands::request_icons(RequestIconsRequest { paths: paths(64) });
    assert_eq!(
        batches.len(),
        1,
        "64 icons should flush as exactly one full batch"
    );
    assert_eq!(batches[0].len(), 64);
}

#[test]
fn request_icons_emits_ceil_n_over_chunk_batches_not_n_events() {
    const CHUNK: usize = 64;
    let total = 2 * CHUNK + 2;
    let batches = commands::request_icons(RequestIconsRequest {
        paths: paths(total),
    });

    let expected_batch_count = total.div_ceil(CHUNK);
    assert_eq!(batches.len(), expected_batch_count);
    assert_eq!(batches[0].len(), CHUNK);
    assert_eq!(batches[1].len(), CHUNK);
    assert_eq!(batches[2].len(), 2);

    let flattened: Vec<IconStateEvent> = batches.into_iter().flatten().collect();
    assert_eq!(flattened.len(), total);
    assert!(flattened.iter().all(|event| event.icon_data_url.is_none()));
    let mut seen: Vec<&str> = flattened.iter().map(|event| event.path.as_str()).collect();
    seen.sort();
    let mut expected: Vec<String> = paths(total);
    expected.sort();
    assert_eq!(seen, expected);
}

mod icon_batch_unit {
    include!("../../src/ipc/icon_batch.rs");

    fn event(path: &str) -> IconStateEvent {
        IconStateEvent {
            path: path.to_string(),
            icon_data_url: None,
        }
    }

    #[test]
    fn push_flushes_once_the_count_threshold_is_reached() {
        let base = Instant::now();
        let mut batcher = IconBatcher::new(base);

        for index in 0..MAX_BATCH - 1 {
            let flushed = batcher.push(event(&format!("/tmp/{index}")), base);
            assert!(
                flushed.is_none(),
                "should not flush before the count threshold"
            );
        }

        let flushed = batcher.push(event("/tmp/last"), base);
        assert_eq!(
            flushed.map(|batch| batch.len()),
            Some(MAX_BATCH),
            "the {MAX_BATCH}th push should flush the full batch"
        );
    }

    #[test]
    fn push_flushes_once_the_time_interval_elapses_even_with_few_icons() {
        let base = Instant::now();
        let mut batcher = IconBatcher::new(base);

        let flushed = batcher.push(event("/tmp/a"), base + Duration::from_millis(10));
        assert!(flushed.is_none());

        let flushed = batcher.push(event("/tmp/b"), base + FLUSH_INTERVAL);
        let batch = flushed.expect("time-based flush should have fired");
        assert_eq!(batch.len(), 2);
    }

    #[test]
    fn drain_remainder_is_none_when_empty_and_some_when_buffered() {
        let base = Instant::now();
        let mut batcher = IconBatcher::new(base);
        assert!(batcher.drain_remainder().is_none(), "nothing buffered yet");

        let flushed = batcher.push(event("/tmp/only"), base);
        assert!(flushed.is_none());

        let remainder = batcher.drain_remainder().expect("one buffered icon");
        assert_eq!(remainder.len(), 1);
        assert!(batcher.drain_remainder().is_none(), "buffer was drained");
    }
}
