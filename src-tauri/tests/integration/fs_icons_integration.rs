use std::fs;
use std::path::Path;

use crate::common::fs_fixtures::TempTree;
use axopane_lib::file_icons::{icon_data_url_for_path, icon_pool, resolve_icon};

#[test]
fn native_icon_lookup_never_touches_the_shell_under_test_utils() {
    let fixture = TempTree::new();
    let exe_path = fixture.root().join("installer.exe");
    fs::write(&exe_path, "binary").expect("exe");

    assert_eq!(icon_data_url_for_path(&exe_path, false), None);
    assert_eq!(icon_data_url_for_path(&exe_path, true), None);
    assert_eq!(resolve_icon(&exe_path, false), None);
    assert_eq!(resolve_icon(&exe_path, true), None);
}

#[test]
fn resolve_icon_skips_directories_and_non_executable_extensions() {
    let fixture = TempTree::new();
    let dir_path = fixture.root().join("subdir");
    fs::create_dir(&dir_path).expect("subdir");
    let text_path = fixture.root().join("readme.txt");
    fs::write(&text_path, "text").expect("readme");

    assert_eq!(resolve_icon(&dir_path, true), None);
    assert_eq!(resolve_icon(&text_path, false), None);
    assert_eq!(resolve_icon(Path::new("no-extension"), false), None);
}

#[test]
fn icon_pool_is_available_and_reusable() {
    let pool = icon_pool().expect("icon pool should build");
    let second = icon_pool().expect("icon pool is memoized");
    assert!(std::ptr::eq(pool, second));

    let (sender, receiver) = std::sync::mpsc::channel();
    pool.spawn(move || {
        let _ = sender.send(());
    });
    receiver
        .recv_timeout(std::time::Duration::from_secs(1))
        .expect("icon pool executed the spawned job");
}
