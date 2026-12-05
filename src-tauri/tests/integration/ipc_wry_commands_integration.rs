use std::fs;
use std::sync::Arc;
use std::time::Duration;

use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::{FolderSizeRequest, FolderSizesRequest};
use axopane_lib::ops::OpsService;
use axopane_lib::persist::PersistenceState;
use axopane_lib::size::SizeService;
use axopane_lib::watch::WatchService;
use tauri::Manager;
use tauri::test::mock_builder;
use tempfile::tempdir;

use crate::common::fs_fixtures::TempTree;
use crate::common::ipc_harness::{MockApp, build_mock_app};
use crate::common::watch::{set_watch, watch_target};

struct ManagedApp {
    _config_dir: tempfile::TempDir,
    app: MockApp,
}

fn build_app() -> ManagedApp {
    let config_dir = tempdir().expect("config dir");
    let persistence = PersistenceState::load(config_dir.path()).expect("persistence");
    let app = build_mock_app(
        mock_builder()
            .manage(persistence)
            .manage(SizeService::default())
            .manage(Arc::new(WatchService::default()))
            .manage(OpsService::new(Duration::from_secs(30))),
    );
    ManagedApp {
        _config_dir: config_dir,
        app,
    }
}

fn watch_service(app: &MockApp) -> Arc<WatchService> {
    Arc::clone(&app.state::<Arc<WatchService>>())
}

#[test]
fn concrete_apphandle_commands_cover_volume_and_watch_wrappers() {
    let ManagedApp { _config_dir, app } = build_app();
    let fixture = TempTree::new();
    let root = fixture.root();
    fixture.write("before.txt", b"before");

    let volumes = commands::list_volumes().expect("list volumes");
    assert!(!volumes.is_empty());

    let watch_target = watch_target(root);
    set_watch(&watch_service(&app), Some(watch_target.clone())).expect("set watch");

    fs::remove_file(root.join("before.txt")).expect("remove");
    fixture.write("after.txt", b"after");

    set_watch(&watch_service(&app), Some(watch_target.clone()))
        .expect("reseed watch after file changes");
    let baseline = axopane_lib::watch::tab_snapshot_for_tests(
        &app.state::<Arc<WatchService>>(),
        &watch_target.tab_id,
    )
    .expect("baseline recorded for tab");
    assert!(baseline.keys().any(|path| path.ends_with("after.txt")));
    assert!(!baseline.keys().any(|path| path.ends_with("before.txt")));

    set_watch(&watch_service(&app), None).expect("clear watch");
}

#[test]
fn concrete_apphandle_commands_cover_size_wrappers() {
    let ManagedApp { _config_dir, app } = build_app();
    let fixture = TempTree::new();
    let size_root = fixture.root().join("sizes");
    fs::create_dir_all(&size_root).expect("sizes dir");
    for index in 0..20 {
        fs::write(size_root.join(format!("file-{index}.txt")), b"1234567890").expect("file");
    }

    commands::request_folder_size(
        FolderSizeRequest {
            path: size_root.to_string_lossy().into_owned(),
            mode: None,
        },
        app.state::<SizeService>(),
    );
    commands::request_folder_sizes(
        FolderSizesRequest {
            paths: vec![size_root.to_string_lossy().into_owned()],
            mode: None,
        },
        app.state::<SizeService>(),
    );
}
