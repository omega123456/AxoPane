use axopane_lib::size::IndexBackend;

#[cfg(windows)]
pub const FILESYSTEM_ROOT: &str = "C:\\";
#[cfg(not(windows))]
pub const FILESYSTEM_ROOT: &str = "/";

#[cfg(windows)]
pub const FIXTURE_NETWORK_ROOT: &str = "Z:\\";
#[cfg(not(windows))]
pub const FIXTURE_NETWORK_ROOT: &str = "/Volumes/fixture-network";

#[cfg(windows)]
pub const FIXTURE_REMOVABLE_ROOT: &str = "D:\\";
#[cfg(not(windows))]
pub const FIXTURE_REMOVABLE_ROOT: &str = "/Volumes/Untitled";

pub fn unavailable_index_backend() -> IndexBackend {
    if cfg!(windows) {
        return IndexBackend::Everything;
    }
    IndexBackend::None
}
