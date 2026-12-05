pub mod fs_fixtures;
pub mod ipc_harness;
pub mod native_menu;
pub mod ops;
pub mod search;
pub mod segment;
#[cfg(target_os = "macos")]
pub mod size_index;
pub mod thumbnail;
pub mod trash;
pub mod wait;
pub mod watch;

pub const LEFT_PANE: &str = "left";
pub const LEFT_TAB: &str = "left-1";
pub const RIGHT_PANE: &str = "right";
pub const RIGHT_TAB: &str = "right-1";

pub const FIXTURE_NETWORK_ROOT: &str = if cfg!(windows) {
    "Z:\\"
} else {
    "/Volumes/fixture-network"
};

pub const UNIX_EPOCH_FILETIME_TICKS: u64 = 116_444_736_000_000_000;
pub const FILETIME_TICKS_PER_SECOND: u64 = 10_000_000;
