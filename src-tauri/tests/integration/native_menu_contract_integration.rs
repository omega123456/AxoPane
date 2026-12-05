use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::{
    InvokeNativeMenuRequest, NativeMenuIconKind, OpenWithRequest, ShowPropertiesRequest,
};
use axopane_lib::native_menu::NativeMenuService;
use tauri::Manager;
use tauri::test::mock_builder;

use crate::common::ipc_harness::build_mock_app;
use crate::common::native_menu::{FIXTURE_FILE, file_request};

#[test]
fn command_contracts_return_safe_test_utils_behavior() {
    let app = build_mock_app(mock_builder().manage(NativeMenuService::default()));

    let response = commands::load_native_menu(
        file_request("req-contract", FIXTURE_FILE),
        app.state::<NativeMenuService>(),
    );

    assert_eq!(response.request_id, "req-contract");
    assert_eq!(response.items.len(), 3);
    assert_eq!(response.items[0].id, "fixture-target-file");
    let terminal_icon = response.items[2].icon.as_ref().expect("fixture icon");
    assert_eq!(terminal_icon.kind, NativeMenuIconKind::DataUrl);
    assert_eq!(terminal_icon.data_url, "data:image/png;base64,RkFLRQ==");
    assert_eq!(terminal_icon.alt.as_deref(), Some("Fixture icon"));

    let invoke_token = response.items[2]
        .invoke_token
        .clone()
        .expect("fake provider token");
    let invoke_result = commands::invoke_native_menu_action(
        InvokeNativeMenuRequest {
            token: invoke_token,
        },
        app.state::<NativeMenuService>(),
    );
    assert!(invoke_result.handled);
    assert_eq!(
        invoke_result.message.as_deref(),
        Some("invoked:fake.openTerminal")
    );

    let stale = commands::invoke_native_menu_action(
        InvokeNativeMenuRequest {
            token: "native:req-contract:9999".to_string(),
        },
        app.state::<NativeMenuService>(),
    );
    assert!(!stale.handled);
    assert_eq!(stale.message.as_deref(), Some("stale-or-unknown-token"));

    let properties = commands::show_properties(
        ShowPropertiesRequest {
            paths: vec![FIXTURE_FILE.to_string()],
        },
        app.state::<NativeMenuService>(),
    );
    assert!(!properties.handled);
    assert_eq!(properties.message.as_deref(), Some("unsupported"));

    let open_with = commands::open_with(
        OpenWithRequest {
            path: FIXTURE_FILE.to_string(),
        },
        app.state::<NativeMenuService>(),
    );
    assert!(!open_with.handled);
    assert_eq!(open_with.message.as_deref(), Some("unsupported"));
}
