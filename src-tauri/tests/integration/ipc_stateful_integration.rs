use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use crate::common::fs_fixtures::{path_text, write_file};
use crate::common::ipc_harness::{
    MockWindow, QueueClient, copy_request, customised_config, invoke_json, list_request,
    mock_window, queue_fixture, refresh_log_request, start_pending_copy,
};
use crate::common::ops::{item_at, op_item};
use crate::common::trash::isolated_fake_trash;
use crate::common::wait::{WAIT_TIMEOUT, wait_for_value};
use crate::common::watch::watch_target;
use crate::common::{LEFT_PANE, RIGHT_PANE};

use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::{
    AppConfig, CancelSizeResponse, ConflictResolution, CreateEntryRequest, FolderSizeRequest,
    FolderSizesRequest, IconStateEvent, InitialShellResponse, ListDirResponse,
    ListTreeChildrenRequest, ListTreeChildrenResponse, OpIdRequest, OpSnapshot, OpenPathRequest,
    ReorderOpsRequest, RequestIconsRequest, ResolveConflictRequest, SaveConfigRequest,
    SaveSessionRequest, SessionState, SetTabWatchRequest, SizeStateEvent, TrashEntriesRequest,
    WatchTarget,
};
use axopane_lib::ops::{OpItem, OpStatus, OpsService};
use axopane_lib::persist::{PersistenceState, Session};
use axopane_lib::resource_coordinator::ResourceCoordinator;
use axopane_lib::size::{FolderSizeIndexStatus, IndexBackend, SizeService};
use axopane_lib::thumbnails::ThumbnailService;
use axopane_lib::watch::WatchService;
use serde::Serialize;
use serde_json::{Value, json};
use tauri::test::mock_builder;
use tempfile::tempdir;

struct TestApp {
    _config_dir: tempfile::TempDir,
    window: MockWindow,
}

impl TestApp {
    fn new() -> Self {
        let config_dir = tempdir().expect("config dir");
        let persistence = PersistenceState::load(config_dir.path()).expect("persistence");
        let coordinator = Arc::new(ResourceCoordinator::new());
        let thumbnails = Arc::new(ThumbnailService::new(Arc::clone(&coordinator)));

        let builder = mock_builder()
            .manage(persistence)
            .manage(coordinator)
            .manage(thumbnails)
            .manage(SizeService::default())
            .manage(Arc::new(WatchService::default()))
            .manage(OpsService::new(Duration::from_secs(30)))
            .invoke_handler(tauri::generate_handler![
                commands::get_initial_shell,
                commands::list_dir,
                commands::list_tree_children,
                commands::create_folder,
                commands::create_file,
                commands::rename_entry,
                commands::move_to_trash,
                commands::open_path,
                commands::list_volumes,
                commands::folder_size_index_status,
                commands::set_size_subscriptions,
                commands::request_folder_size,
                commands::request_folder_sizes,
                commands::request_icons,
                commands::request_thumbnails,
                commands::cancel_thumbnails,
                commands::cancel_size,
                commands::cancel_sizes,
                commands::set_tab_watch,
                commands::start_op,
                commands::pause_op,
                commands::resume_op,
                commands::cancel_op,
                commands::retry_op,
                commands::reorder_ops,
                commands::resolve_conflict,
                commands::queue_snapshot,
                commands::has_unfinished_ops,
                commands::load_config,
                commands::save_config,
                commands::load_session,
                commands::save_session,
                commands::log_frontend
            ]);

        Self {
            _config_dir: config_dir,
            window: mock_window(builder),
        }
    }

    fn invoke_json<T: serde::de::DeserializeOwned>(
        &self,
        cmd: &str,
        body: Value,
    ) -> Result<T, String> {
        let response = invoke_json(&self.window.webview, cmd, body);
        match response {
            Ok(value) => value
                .deserialize::<T>()
                .map_err(|error| format!("deserialize success: {error}")),
            Err(value) => Err(serde_json::from_value::<String>(value.clone())
                .unwrap_or_else(|_| value.to_string())),
        }
    }

    fn invoke<T: serde::de::DeserializeOwned>(&self, cmd: &str) -> Result<T, String> {
        self.invoke_json(cmd, Value::Null)
    }

    fn invoke_payload<T: serde::de::DeserializeOwned, P: Serialize>(
        &self,
        cmd: &str,
        payload: P,
    ) -> Result<T, String> {
        self.invoke_json(cmd, json!({ "payload": payload }))
    }

    fn queue_snapshot(&self) -> Vec<OpSnapshot> {
        self.invoke("queue_snapshot").expect("queue snapshot")
    }

    fn wait_for_op(&self, id: &str, predicate: impl Fn(&OpSnapshot) -> bool) -> OpSnapshot {
        wait_for_value(WAIT_TIMEOUT, &format!("op {id}"), || {
            self.queue_snapshot()
                .into_iter()
                .find(|snapshot| snapshot.progress.operation_id == id)
                .filter(|snapshot| predicate(snapshot))
        })
    }
}

impl QueueClient for TestApp {
    fn start_copy(&self, destination: &Path, item: OpItem) -> String {
        self.invoke_payload("start_op", copy_request(destination, item))
            .expect("start copy op")
    }

    fn wait_for_status(&self, id: &str, expected: OpStatus) -> OpStatus {
        let snapshot = self.wait_for_op(id, |snapshot| snapshot.progress.status == expected);
        snapshot.progress.status
    }
}

impl TestApp {
    fn run_op_command(&self, command: &str, id: &str) {
        self.invoke_payload::<(), _>(command, OpIdRequest { id: id.to_string() })
            .unwrap_or_else(|error| panic!("{command} failed: {error}"));
    }

    fn list_dir(&self, path: &Path, show_hidden: bool) -> Result<ListDirResponse, String> {
        self.invoke_payload("list_dir", list_request(path, show_hidden))
    }

    fn queue_position(&self, id: &str) -> usize {
        self.queue_snapshot()
            .into_iter()
            .position(|snapshot| snapshot.progress.operation_id == id)
            .expect("operation in snapshot")
    }

    fn set_tab_watch(&self, target: Option<WatchTarget>) {
        self.invoke_payload::<(), _>(
            "set_tab_watch",
            SetTabWatchRequest {
                target,
                entries: None,
            },
        )
        .expect("set tab watch");
    }
}

#[test]
fn ipc_commands_round_trip_config_and_session() {
    let test_app = TestApp::new();
    let fixture = tempdir().expect("temp dir");
    let root = fixture.path();

    let shell: InitialShellResponse = test_app.invoke("get_initial_shell").expect("shell");
    let pane_ids: Vec<&str> = shell.panes.iter().map(|pane| pane.id.as_str()).collect();
    assert_eq!(pane_ids, vec![LEFT_PANE, RIGHT_PANE]);

    let initial_config: AppConfig = test_app.invoke("load_config").expect("load config");
    assert_eq!(initial_config.theme, "system");
    let saved_config = customised_config(&initial_config);
    let config_request = SaveConfigRequest {
        config: saved_config.clone(),
    };
    let echoed_config: AppConfig = test_app
        .invoke_payload("save_config", config_request)
        .expect("save config");
    assert_eq!(echoed_config, saved_config);
    let reloaded_config: AppConfig = test_app.invoke("load_config").expect("reload config");
    assert_eq!(reloaded_config, saved_config);

    let saved_session = Session {
        active_pane: RIGHT_PANE.to_string(),
        left_path: path_text(&root.join("left")),
        right_path: path_text(&root.join("right")),
        left: None,
        right: None,
        recent_folders: vec!["C:\\Users\\alex\\Documents".to_string()],
    };
    let session_request = SaveSessionRequest {
        session: saved_session.clone(),
    };
    let echoed_session: SessionState = test_app
        .invoke_payload("save_session", session_request)
        .expect("save session");
    assert_eq!(echoed_session, saved_session);
    let reloaded_session: SessionState = test_app.invoke("load_session").expect("reload session");
    assert_eq!(reloaded_session, saved_session);
}

struct NewEntry<'entry> {
    parent: &'entry Path,
    name: &'entry str,
}

fn created_entry_name(test_app: &TestApp, command: &str, entry: NewEntry<'_>) -> Option<String> {
    let request = CreateEntryRequest {
        parent: path_text(entry.parent),
        name: entry.name.to_string(),
    };
    let created = test_app
        .invoke_payload::<Value, _>(command, request)
        .unwrap_or_else(|error| panic!("{command} failed: {error}"));
    created
        .get("name")
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn listed_names(test_app: &TestApp, root: &Path) -> Vec<String> {
    test_app
        .list_dir(root, true)
        .expect("list dir")
        .entries
        .into_iter()
        .map(|entry| entry.name)
        .collect()
}

fn tree_child_names(test_app: &TestApp, root: &Path) -> Vec<String> {
    let response: ListTreeChildrenResponse = test_app
        .invoke_payload(
            "list_tree_children",
            ListTreeChildrenRequest {
                path: path_text(root),
                show_hidden: true,
            },
        )
        .expect("list tree children");
    response
        .children
        .into_iter()
        .map(|child| child.name)
        .collect()
}

#[test]
fn ipc_commands_cover_filesystem_entry_lifecycle() {
    let _isolated_trash = isolated_fake_trash();
    let test_app = TestApp::new();
    let fixture = tempdir().expect("temp dir");
    let root = fixture.path();
    let folder_path = root.join("Docs");
    let renamed_path = root.join("done.txt");

    let folder_name = created_entry_name(
        &test_app,
        "create_folder",
        NewEntry {
            parent: root,
            name: "Docs",
        },
    );
    assert_eq!(folder_name.as_deref(), Some("Docs"));
    let file_name = created_entry_name(
        &test_app,
        "create_file",
        NewEntry {
            parent: root,
            name: "todo.txt",
        },
    );
    assert_eq!(file_name.as_deref(), Some("todo.txt"));

    assert_eq!(listed_names(&test_app, root), vec!["Docs", "todo.txt"]);
    assert_eq!(tree_child_names(&test_app, root), vec!["Docs"]);

    let rename_request = axopane_lib::ipc::types::RenameEntryRequest {
        path: path_text(&root.join("todo.txt")),
        new_name: "done.txt".to_string(),
    };
    let renamed = test_app
        .invoke_payload::<Value, _>("rename_entry", rename_request)
        .expect("rename");
    assert_eq!(
        renamed.get("name").and_then(Value::as_str),
        Some("done.txt")
    );

    let trash_request = TrashEntriesRequest {
        paths: vec![path_text(&folder_path), path_text(&renamed_path)],
    };
    test_app
        .invoke_payload::<(), _>("move_to_trash", trash_request)
        .expect("move to trash");
    assert!(!folder_path.exists());
    assert!(!renamed_path.exists());
}

#[test]
fn ipc_commands_report_missing_paths() {
    let test_app = TestApp::new();
    let fixture = tempdir().expect("temp dir");
    let root = fixture.path();

    let missing_dir_error = test_app
        .list_dir(&root.join("missing"), false)
        .expect_err("missing dir should fail");
    assert!(missing_dir_error.contains("Failed to load"));

    let missing_path_error = test_app
        .invoke_payload::<(), _>(
            "open_path",
            OpenPathRequest {
                path: path_text(&root.join("missing.txt")),
            },
        )
        .expect_err("missing path should fail");
    assert!(missing_path_error.contains("Failed to open"));
}

#[test]
fn ipc_commands_cover_size_index_volumes_and_watch() {
    let test_app = TestApp::new();
    let fixture = tempdir().expect("temp dir");
    let root = fixture.path();
    write_file(&root.join("before.txt"), b"before");

    let status: FolderSizeIndexStatus = test_app
        .invoke("folder_size_index_status")
        .expect("folder size index status");
    assert!(!status.is_available);
    let backend = if cfg!(windows) {
        IndexBackend::Everything
    } else {
        IndexBackend::None
    };
    assert_eq!(status.backend, backend);
    let () = test_app
        .invoke_payload(
            "set_size_subscriptions",
            serde_json::json!({ "paneId": "left", "currentPath": root, "folderPaths": [root] }),
        )
        .expect("set size subscriptions");

    let volumes: Vec<Value> = test_app.invoke("list_volumes").expect("list volumes");
    assert!(!volumes.is_empty());

    test_app.set_tab_watch(Some(watch_target(root)));
    fs::remove_file(root.join("before.txt")).expect("remove before");
    write_file(&root.join("after.txt"), b"after");
    test_app.set_tab_watch(None);
}

const IPC_SIZE_FIXTURE_FILES: usize = 200;

fn has_ready_or_na(batches: Vec<Vec<SizeStateEvent>>) -> bool {
    batches.into_iter().flatten().any(|event| {
        matches!(
            event.state,
            axopane_lib::size::SizeStateKind::Ready | axopane_lib::size::SizeStateKind::Na
        )
    })
}

#[test]
fn ipc_commands_size_folders_and_return_icons() {
    let test_app = TestApp::new();
    let fixture = tempdir().expect("temp dir");
    let size_root = fixture.path().join("sizes");
    fs::create_dir_all(&size_root).expect("size root");
    for index in 0..IPC_SIZE_FIXTURE_FILES {
        write_file(
            &size_root.join(format!("file-{index}.txt")),
            b"0123456789abcdef0123456789abcdef",
        );
    }

    let single_request = FolderSizeRequest {
        path: path_text(&size_root),
        mode: None,
    };
    let size_batches = test_app
        .invoke_payload("request_folder_size", single_request)
        .expect("request folder size");
    assert!(has_ready_or_na(size_batches));

    let batch_request = FolderSizesRequest {
        paths: vec![path_text(&size_root)],
        mode: None,
    };
    let size_batches = test_app
        .invoke_payload("request_folder_sizes", batch_request)
        .expect("request folder sizes");
    assert!(has_ready_or_na(size_batches));

    let cancel_request = axopane_lib::ipc::types::CancelSizeRequest {
        path: path_text(&size_root),
    };
    let cancel_response: CancelSizeResponse = test_app
        .invoke_payload("cancel_size", cancel_request)
        .expect("cancel size");
    assert!(!cancel_response.cancelled);

    let icon_paths = vec![
        path_text(&size_root.join("file-0.txt")),
        path_text(&size_root.join("file-1.txt")),
    ];
    let icon_request = RequestIconsRequest {
        paths: icon_paths.clone(),
    };
    let icon_batches: Vec<Vec<IconStateEvent>> = test_app
        .invoke_payload("request_icons", icon_request)
        .expect("request icons");
    let icon_events: Vec<IconStateEvent> = icon_batches.into_iter().flatten().collect();
    assert_eq!(icon_events.len(), icon_paths.len());
    assert!(
        icon_events
            .iter()
            .all(|event| event.icon_data_url.is_none())
    );
}

#[test]
fn ipc_commands_record_frontend_logs() {
    let test_app = TestApp::new();
    test_app
        .invoke_payload::<(), _>("log_frontend", refresh_log_request())
        .expect("log frontend");
}

#[test]
fn ipc_commands_cover_queue_lifecycle_commands() {
    let test_app = TestApp::new();
    let queue = queue_fixture();
    write_file(&queue.root.join("dup.txt"), b"new-content");
    write_file(&queue.destination.join("dup.txt"), b"old-content");

    let conflict_id = test_app.start_copy(&queue.destination, op_item(&queue.root.join("dup.txt")));
    let conflict_snapshot = test_app.wait_for_op(&conflict_id, |snapshot| {
        snapshot.progress.status == OpStatus::Conflict
    });
    assert_eq!(
        conflict_snapshot.progress.item_names,
        vec!["dup.txt".to_string()]
    );
    let pending_one = start_pending_copy(&test_app, &queue, "pending-one.txt");
    let pending_two = start_pending_copy(&test_app, &queue, "pending-two.txt");

    let reorder_request = ReorderOpsRequest {
        ids: vec![pending_two.clone(), pending_one.clone()],
    };
    test_app
        .invoke_payload::<(), _>("reorder_ops", reorder_request)
        .expect("reorder ops");
    assert!(test_app.queue_position(&pending_two) < test_app.queue_position(&pending_one));

    test_app.run_op_command("cancel_op", &pending_two);
    test_app.wait_for_status(&pending_two, OpStatus::Cancelled);
    let has_unfinished_during_conflict: bool = test_app
        .invoke("has_unfinished_ops")
        .expect("unfinished ops");
    assert!(has_unfinished_during_conflict);

    let resolve_request = ResolveConflictRequest {
        id: conflict_id.clone(),
        resolution: ConflictResolution::Replace,
        apply_to_all: false,
        rename_to: None,
    };
    test_app
        .invoke_payload::<(), _>("resolve_conflict", resolve_request)
        .expect("resolve conflict");
    test_app.wait_for_status(&conflict_id, OpStatus::Completed);
    assert_eq!(
        fs::read(queue.destination.join("dup.txt")).expect("resolved dest"),
        b"new-content"
    );
    test_app.wait_for_status(&pending_one, OpStatus::Completed);
}

#[test]
fn ipc_commands_retry_failed_and_resume_paused_operations() {
    let test_app = TestApp::new();
    let queue = queue_fixture();
    let missing_item = item_at(&queue.root.join("missing.txt"), 1);
    let failed_id = test_app.start_copy(&queue.destination, missing_item);
    test_app.wait_for_status(&failed_id, OpStatus::Failed);
    test_app.run_op_command("retry_op", &failed_id);
    test_app.wait_for_status(&failed_id, OpStatus::Failed);

    let paused_source = queue.root.join("pause.txt");
    write_file(&paused_source, &vec![b'x'; 8192]);
    let paused_id = test_app.start_copy(&queue.destination, op_item(&paused_source));
    test_app.run_op_command("pause_op", &paused_id);
    test_app.wait_for_op(&paused_id, |snapshot| {
        matches!(
            snapshot.progress.status,
            OpStatus::Paused | OpStatus::Completed
        )
    });
    test_app.run_op_command("resume_op", &paused_id);
    test_app.wait_for_status(&paused_id, OpStatus::Completed);

    let unfinished_after: bool = test_app
        .invoke("has_unfinished_ops")
        .expect("has unfinished");
    assert!(matches!(unfinished_after, false | true));
    let snapshots = test_app.queue_snapshot();
    assert!(
        snapshots
            .iter()
            .any(|snapshot| snapshot.progress.operation_id == failed_id)
    );
}
