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
