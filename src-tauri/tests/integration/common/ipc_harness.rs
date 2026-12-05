use std::path::{Path, PathBuf};

use axopane_lib::fs::{SortDirection, SortKey};
use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::{ListDirRequest, LogFrontendRequest};
use axopane_lib::ops::{OpItem, OpKind, OpStatus, OpsService, StartOpRequest};
use axopane_lib::persist::Config;
use serde_json::Value;
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_context, noop_assets};
use tauri::webview::InvokeRequest;
use tauri::{App, Builder, State, WebviewWindow, WebviewWindowBuilder};

use crate::common::fs_fixtures::{TempTree, path_text, write_file};
use crate::common::ops::op_item;
use crate::common::wait::{WAIT_TIMEOUT, wait_for_value};

pub const MAIN_WINDOW: &str = "main";
pub const SUCCESS_CALLBACK: u32 = 0;
pub const ERROR_CALLBACK: u32 = 1;

#[cfg(windows)]
const INVOKE_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const INVOKE_ORIGIN: &str = "tauri://localhost";

pub type MockApp = App<MockRuntime>;
pub type MockWebview = WebviewWindow<MockRuntime>;

pub struct MockWindow {
    pub app: MockApp,
    pub webview: MockWebview,
}

pub fn build_mock_app(builder: Builder<MockRuntime>) -> MockApp {
    builder
        .build(mock_context(noop_assets()))
        .expect("mock app")
}

pub fn mock_window(builder: Builder<MockRuntime>) -> MockWindow {
    let app = build_mock_app(builder);
    let webview = WebviewWindowBuilder::new(&app, MAIN_WINDOW, Default::default())
        .build()
        .expect("webview");
    MockWindow { app, webview }
}

pub fn invoke_json(
    webview: &MockWebview,
    cmd: &str,
    body: Value,
) -> Result<InvokeResponseBody, Value> {
    get_ipc_response(
        webview,
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(SUCCESS_CALLBACK),
            error: CallbackFn(ERROR_CALLBACK),
            url: INVOKE_ORIGIN.parse().expect("invoke url"),
            body: InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
}

pub fn as_state<T: Send + Sync + 'static>(value: &T) -> State<'_, T> {
    // Safety: tauri::State is a transparent wrapper over a shared reference that outlives the call.
    unsafe { std::mem::transmute::<&T, State<'_, T>>(value) }
}

pub fn list_request(path: &Path, show_hidden: bool) -> ListDirRequest {
    ListDirRequest {
        path: path_text(path),
        sort_key: SortKey::Name,
        sort_direction: SortDirection::Asc,
        filter: String::new(),
        show_hidden,
        include_item_counts: true,
    }
}

pub fn refresh_log_request() -> LogFrontendRequest {
    LogFrontendRequest {
        level: "trace".to_string(),
        message: "refresh issued".to_string(),
        category: Some("ipc".to_string()),
        details: Some("{\"path\":\"left\"}".to_string()),
    }
}

pub fn customised_config(initial: &Config) -> Config {
    Config {
        theme: "dark".to_string(),
        show_hidden_files: true,
        dismissed_everything_banner: true,
        update_check_interval: "12h".to_string(),
        log_level: "debug".to_string(),
        ..initial.clone()
    }
}

pub fn copy_request(destination: &Path, item: OpItem) -> StartOpRequest {
    StartOpRequest {
        kind: OpKind::Copy,
        destination_dir: path_text(destination),
        items: vec![item],
    }
}

pub trait QueueClient {
    fn start_copy(&self, destination: &Path, item: OpItem) -> String;
    fn wait_for_status(&self, id: &str, expected: OpStatus) -> OpStatus;
}

impl QueueClient for OpsService {
    fn start_copy(&self, destination: &Path, item: OpItem) -> String {
        commands::start_op(copy_request(destination, item), as_state(self))
    }

    fn wait_for_status(&self, id: &str, expected: OpStatus) -> OpStatus {
        wait_for_value(WAIT_TIMEOUT, &format!("op {id}"), || {
            commands::queue_snapshot(as_state(self))
                .into_iter()
                .map(|snapshot| snapshot.progress)
                .find(|progress| progress.operation_id == id)
                .map(|progress| progress.status)
                .filter(|status| *status == expected)
        })
    }
}

pub struct QueueFixture {
    _temp: TempTree,
    pub root: PathBuf,
    pub destination: PathBuf,
}

pub fn queue_fixture() -> QueueFixture {
    let temp = TempTree::new();
    let root = temp.root().to_path_buf();
    let destination = temp.dir("dest");
    QueueFixture {
        _temp: temp,
        root,
        destination,
    }
}

pub fn start_pending_copy(client: &impl QueueClient, queue: &QueueFixture, name: &str) -> String {
    let source = queue.root.join(name);
    write_file(&source, name.as_bytes());
    let id = client.start_copy(&queue.destination, op_item(&source));
    client.wait_for_status(&id, OpStatus::Pending);
    id
}
