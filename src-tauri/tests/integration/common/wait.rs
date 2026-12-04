use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

pub const WAIT_TIMEOUT: Duration = Duration::from_millis(1500);
pub const POLL_INTERVAL: Duration = Duration::from_millis(2);

static CHANGES: Mutex<u64> = Mutex::new(0);
static CHANGED: Condvar = Condvar::new();

pub fn notify_change() {
    *CHANGES.lock().unwrap() += 1;
    CHANGED.notify_all();
}

pub fn wait_until(timeout: Duration, failure_message: &str, mut condition: impl FnMut() -> bool) {
    wait_for_value(timeout, failure_message, || condition().then_some(()));
}

pub fn wait_for_value<T>(
    timeout: Duration,
    failure_message: &str,
    mut produce: impl FnMut() -> Option<T>,
) -> T {
    let deadline = Instant::now() + timeout;
    loop {
        let seen = change_count();
        if let Some(value) = produce() {
            return value;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        assert!(
            !remaining.is_zero(),
            "timed out waiting for {failure_message}"
        );
        sleep_until_change(seen, remaining.min(POLL_INTERVAL));
    }
}

fn change_count() -> u64 {
    *CHANGES.lock().unwrap()
}

fn sleep_until_change(seen: u64, longest: Duration) {
    let changes = CHANGES.lock().unwrap();
    let still_unchanged = |now: &mut u64| *now == seen;
    drop(CHANGED.wait_timeout_while(changes, longest, still_unchanged));
}
