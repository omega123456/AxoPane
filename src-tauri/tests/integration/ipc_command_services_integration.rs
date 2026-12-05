use std::sync::Arc;

use axopane_lib::directory_session::{
    BeginNavigationRequest, BeginNavigationResponse, DirectorySessionService, ViewParams,
};
use axopane_lib::fs::{SortDirection, SortKey};
use axopane_lib::ipc::commands;
use axopane_lib::resource_coordinator::ResourceCoordinator;
use axopane_lib::volumes::registry::VolumeRegistry;
use serde_json::json;
use tauri::test::mock_builder;

use crate::common::fs_fixtures::TempTree;
use crate::common::ipc_harness::{invoke_json, mock_window};
use crate::common::{LEFT_PANE, LEFT_TAB};

const BEGIN_DIRECTORY_SESSION: &str = "begin_directory_session";

fn navigation_request(path: &str) -> BeginNavigationRequest {
    BeginNavigationRequest {
        pane_id: LEFT_PANE.to_string(),
        tab_id: LEFT_TAB.to_string(),
        path: path.to_string(),
        view: ViewParams {
            sort_key: SortKey::Name,
            sort_direction: SortDirection::Asc,
            filter: String::new(),
            show_hidden: false,
            include_item_counts: false,
        },
    }
}

#[test]
fn begin_directory_session_resolves_its_navigation_services_from_managed_state() {
    let fixture = TempTree::new();
    fixture.write("first.txt", b"first");
    fixture.write("second.txt", b"second");

    let window = mock_window(
        mock_builder()
            .manage(Arc::new(DirectorySessionService::default()))
            .manage(Arc::new(VolumeRegistry::default()))
            .manage(Arc::new(ResourceCoordinator::new()))
            .invoke_handler(tauri::generate_handler![commands::begin_directory_session]),
    );

    let payload = navigation_request(&fixture.root_text());
    let response = invoke_json(
        &window.webview,
        BEGIN_DIRECTORY_SESSION,
        json!({ "payload": payload }),
    )
    .expect("begin directory session succeeds");
    let navigation: BeginNavigationResponse =
        response.deserialize().expect("begin navigation response");

    assert_eq!(navigation.total_rows, 2);
}
