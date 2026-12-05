use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::execution::WorkerContext;
use super::measure::measure_path_size;
use super::{
    CurrentFileProgress, ETA_STABILIZATION_SAMPLES, LockOperation, OpItem, OpKind, OpState,
    PROGRESS_EMIT_INTERVAL, ProgressEmitter, RateSample,
};

pub struct TransferThrottle {
    last_emit: Instant,
    interval: Duration,
}

impl TransferThrottle {
    pub(super) fn new(last_emit: Instant, interval: Duration) -> Self {
        Self {
            last_emit,
            interval,
        }
    }

    pub(super) fn starting_now(context: &WorkerContext<'_>) -> Self {
        Self::new((context.instant_now)(), PROGRESS_EMIT_INTERVAL)
    }

    fn claim_emission(&mut self, now: Instant) -> bool {
        let since_last_emit = now.saturating_duration_since(self.last_emit);
        if since_last_emit < self.interval {
            return false;
        }
        self.last_emit = now;
        true
    }
}

pub(super) fn emit_operation_progress(progress: &Option<ProgressEmitter>, operation: &OpState) {
    if let Some(emitter) = progress {
        emitter(operation.progress());
    }
}

fn maybe_emit_transfer(
    context: &WorkerContext<'_>,
    operation: &OpState,
    throttle: Option<&mut TransferThrottle>,
) {
    let emission_due =
        throttle.is_none_or(|throttle| throttle.claim_emission((context.instant_now)()));
    if emission_due {
        emit_operation_progress(context.progress, operation);
    }
}

pub(super) fn measure_totals_up_front(
    items: &[OpItem],
    shared_operation: &Arc<Mutex<OpState>>,
    progress: &Option<ProgressEmitter>,
) {
    let (kind, cancel) = {
        let operation = shared_operation.lock_operation();
        (operation.kind, operation.cancel.clone())
    };
    if !matches!(kind, OpKind::Delete | OpKind::Copy) {
        return;
    }

    let follow_symlinks = false;
    let mut discovered_bytes = 0_u64;
    for item in items.iter().filter(|item| item.size_bytes == 0) {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        discovered_bytes = discovered_bytes.saturating_add(measure_path_size(
            &PathBuf::from(&item.source_path),
            &cancel,
            follow_symlinks,
        ));
    }

    if discovered_bytes == 0 {
        return;
    }
    if cancel.load(Ordering::Relaxed) {
        return;
    }

    let mut operation = shared_operation.lock_operation();
    operation.total_bytes = operation.total_bytes.saturating_add(discovered_bytes);
    emit_operation_progress(progress, &operation);
}

pub(super) fn advance_item(context: &WorkerContext<'_>, _item: &OpItem) {
    let mut operation = context.shared_operation.lock_operation();
    operation.runtime.completed_items += 1;
    operation.clear_current_file();
    refresh_rate_locked_with_now(&mut operation, context.rate_clock());

    emit_operation_progress(context.progress, &operation);
}

pub(super) fn count_skipped_bytes(context: &WorkerContext<'_>, skipped_bytes: u64) {
    if skipped_bytes == 0 {
        return;
    }
    let mut operation = context.shared_operation.lock_operation();
    operation.runtime.copied_bytes = operation.runtime.copied_bytes.saturating_add(skipped_bytes);
    emit_operation_progress(context.progress, &operation);
}

pub(super) fn report_chunk_progress(
    context: &WorkerContext<'_>,
    copied_delta: u64,
    throttle: Option<&mut TransferThrottle>,
) {
    let mut operation = context.shared_operation.lock_operation();
    operation.runtime.current_file.copied = operation
        .runtime
        .current_file
        .copied
        .saturating_add(copied_delta);
    refresh_rate_locked_with_now(&mut operation, context.rate_clock());
    maybe_emit_transfer(context, &operation, throttle);
}

pub(super) fn add_discovered_total(
    context: &WorkerContext<'_>,
    discovered_bytes: u64,
    throttle: Option<&mut TransferThrottle>,
) {
    if discovered_bytes == 0 {
        return;
    }
    let mut operation = context.shared_operation.lock_operation();
    operation.total_bytes = operation.total_bytes.saturating_add(discovered_bytes);
    maybe_emit_transfer(context, &operation, throttle);
}

pub(super) struct FileProgressStart<'path> {
    pub source: &'path Path,
    pub total_bytes: u64,
}

fn current_file_label(source: &Path) -> String {
    source
        .file_name()
        .and_then(|name| name.to_str())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| source.to_string_lossy().into_owned())
}

pub(super) fn begin_file_progress(
    context: &WorkerContext<'_>,
    file: FileProgressStart<'_>,
    throttle: Option<&mut TransferThrottle>,
) {
    let mut operation = context.shared_operation.lock_operation();
    operation.runtime.current_file = CurrentFileProgress {
        name: Some(current_file_label(file.source)),
        copied: 0,
        total: file.total_bytes,
    };
    maybe_emit_transfer(context, &operation, throttle);
}

pub(super) fn finish_file_progress(
    context: &WorkerContext<'_>,
    throttle: Option<&mut TransferThrottle>,
) {
    let mut operation = context.shared_operation.lock_operation();
    operation.runtime.copied_bytes = operation
        .runtime
        .copied_bytes
        .saturating_add(operation.runtime.current_file.copied);
    operation.clear_current_file();
    refresh_rate_locked_with_now(&mut operation, context.rate_clock());
    maybe_emit_transfer(context, &operation, throttle);
}

pub(super) struct RateClock {
    pub start: Instant,
    pub rate_window: Duration,
    pub now: Instant,
}

pub(super) fn refresh_rate_locked_with_now(operation: &mut OpState, clock: RateClock) {
    let RateClock {
        start,
        rate_window,
        now,
    } = clock;
    operation.runtime.sample_count += 1;
    let visible_copied = operation.visible_copied_bytes();
    let last_sample = operation.runtime.rate_sample.unwrap_or(RateSample {
        at: start,
        bytes: 0,
    });
    let last_sample_at = last_sample.at;
    let last_sample_bytes = last_sample.bytes;
    let should_recompute = rate_window.is_zero()
        || operation.runtime.bytes_per_second == 0
        || now.duration_since(last_sample_at) >= rate_window;

    if should_recompute {
        let sample_elapsed = now.duration_since(last_sample_at);
        let sample_bytes = visible_copied.saturating_sub(last_sample_bytes);
        operation.runtime.bytes_per_second = bytes_per_second(sample_bytes, sample_elapsed);
        operation.runtime.rate_sample = Some(RateSample {
            at: now,
            bytes: visible_copied,
        });
    }

    let stable_rate = bytes_per_second(visible_copied, start.elapsed());
    let rate_is_stable =
        operation.runtime.sample_count >= ETA_STABILIZATION_SAMPLES && stable_rate > 0;
    if rate_is_stable {
        let remaining = operation.total_bytes.saturating_sub(visible_copied);
        operation.runtime.eta_seconds = Some(remaining / stable_rate.max(1));
    }
}

fn bytes_per_second(bytes: u64, elapsed: Duration) -> u64 {
    const NANOS_PER_SECOND: u128 = 1_000_000_000;
    const MIN_ELAPSED_NANOS: u128 = 1_000_000;
    let elapsed_nanos = elapsed.as_nanos().max(MIN_ELAPSED_NANOS);
    let rate = u128::from(bytes).saturating_mul(NANOS_PER_SECOND) / elapsed_nanos;
    u64::try_from(rate).unwrap_or(u64::MAX)
}
pub(super) fn maybe_emit_delete(context: &WorkerContext<'_>, throttle: &mut TransferThrottle) {
    if !throttle.claim_emission((context.instant_now)()) {
        return;
    }
    let operation = context.shared_operation.lock_operation();
    emit_operation_progress(context.progress, &operation);
}
