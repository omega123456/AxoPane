use std::sync::Arc;

use axopane_lib::directory_session::DirectorySessionService;
use axopane_lib::fs::SortDirection;
use axopane_lib::ipc::commands;
use axopane_lib::ipc::events;
use axopane_lib::ipc::mock;
use axopane_lib::ipc::types::{
    ActiveItemsSortRequest, ActiveItemsSortResponse, CreateEntryRequest, FileClipboardMode,
    ItemCountRequestContext, ListTreeChildrenRequest, OpenPathRequest,
    PasteClipboardContentRequest, RenameEntryRequest, TrashEntriesRequest,
    VisibleItemCountsRequest, WriteFileClipboardRequest,
};
use axopane_lib::item_counts::ItemCountService;
use axopane_lib::pasted_content::PastedContent;
use tauri::Manager;
use tauri::test::mock_builder;

use crate::common::fs_fixtures::{TempTree, path_text};
use crate::common::ipc_harness::{build_mock_app, list_request};
use crate::common::trash::isolated_fake_trash;
use crate::common::{LEFT_PANE, LEFT_TAB, RIGHT_PANE};

#[test]
fn exposes_mock_contract_data() {
    let shell = mock::initial_shell();
    let pane_ids: Vec<&str> = shell.panes.iter().map(|pane| pane.id.as_str()).collect();
    assert_eq!(pane_ids, vec![LEFT_PANE, RIGHT_PANE]);
    assert_eq!(shell.tree_roots[0].label, "This PC");

    let config = mock::config();
    assert_eq!(config.theme, "system");
    assert!(!config.show_hidden_files);

    let session = mock::session();
    assert_eq!(session.active_pane, LEFT_PANE);
    assert_eq!(session.left_path, "C:\\Users\\Omega");
}

#[test]
fn exposes_event_channel_names() {
    assert_eq!(events::DIR_PATCH, "dir://patch");
    assert_eq!(events::ITEM_COUNT, "item-count://state");
    assert_eq!(events::WATCH_ERROR, "watch://error");
    assert_eq!(events::THUMBNAIL_STATE, "thumbnail://state");
}

#[test]
fn create_rename_delete_commands_round_trip() {
    let _isolated_trash = isolated_fake_trash();
    let fixture = TempTree::new();
    let parent = fixture.root_text();

    let folder = commands::create_folder(CreateEntryRequest {
        parent: parent.clone(),
        name: "Docs".to_string(),
    })
    .expect("create folder");
    assert!(folder.is_dir);

    let file = commands::create_file(CreateEntryRequest {
        parent: parent.clone(),
        name: "todo.txt".to_string(),
    })
    .expect("create file");
    assert!(!file.is_dir);

    let renamed = commands::rename_entry(RenameEntryRequest {
        path: file.path.clone(),
        new_name: "done.txt".to_string(),
    })
    .expect("rename");
    assert_eq!(renamed.name, "done.txt");

    commands::move_to_trash(TrashEntriesRequest {
        paths: vec![renamed.path.clone(), folder.path.clone()],
    })
    .expect("move to trash");
    assert!(!fixture.join("done.txt").exists());
    assert!(!fixture.join("Docs").exists());
}

#[test]
fn create_command_surfaces_errors_as_strings() {
    let fixture = TempTree::new();
    let parent = fixture.root_text();
    fixture.dir("Taken");

    let error = commands::create_folder(CreateEntryRequest {
        parent,
        name: "Taken".to_string(),
    })
    .expect_err("should conflict");
    assert!(error.contains("Failed to create folder"));
}

#[test]
fn list_dir_command_surfaces_errors_as_strings() {
    let fixture = TempTree::new();
    let missing = fixture.join("missing");

    let error = commands::list_dir(list_request(&missing, false)).expect_err("missing directory");

    assert!(error.contains("Failed to load"));
    assert!(error.contains("missing"));
}

#[test]
fn list_tree_children_command_returns_directories_only() {
    let fixture = TempTree::new();
    fixture.dir("Docs");
    fixture.write("todo.txt", "todo");

    let response = commands::list_tree_children(ListTreeChildrenRequest {
        path: fixture.root_text(),
        show_hidden: true,
    })
    .expect("tree children");

    let child_names: Vec<&str> = response
        .children
        .iter()
        .map(|child| child.name.as_str())
        .collect();
    assert_eq!(child_names, vec!["Docs"]);
}

#[test]
fn file_rename_and_delete_commands_surface_errors_as_strings() {
    let fixture = TempTree::new();
    let parent = fixture.root_text();
    fixture.write("taken.txt", "taken");
    let source = fixture.write("source.txt", "source");

    let create_error = commands::create_file(CreateEntryRequest {
        parent: parent.clone(),
        name: "taken.txt".to_string(),
    })
    .expect_err("create conflict");
    assert!(create_error.contains("Failed to create file"));

    let rename_error = commands::rename_entry(RenameEntryRequest {
        path: path_text(&source),
        new_name: "taken.txt".to_string(),
    })
    .expect_err("rename conflict");
    assert!(rename_error.contains("Failed to rename"));

    let delete_error = commands::move_to_trash(TrashEntriesRequest {
        paths: vec![path_text(&fixture.join("missing.txt"))],
    })
    .expect_err("trash missing");
    assert!(delete_error.contains("Failed to move items to trash"));
}

#[cfg(feature = "test-utils")]
#[test]
fn open_path_command_uses_safe_test_utils_fallback() {
    let fixture = TempTree::new();
    let file_path = fixture.write("report.txt", b"report");

    let error = commands::open_path(OpenPathRequest {
        path: path_text(&file_path),
    })
    .expect_err("test-utils should block real app launching");

    assert!(error.contains("unsupported"));
}

#[cfg(feature = "test-utils")]
#[test]
fn restart_as_admin_command_uses_safe_test_utils_fallback() {
    let error = commands::restart_as_admin().expect_err("test-utils should block real elevation");

    assert!(error.contains("Failed to restart with administrator permissions"));
    assert!(error.contains("unsupported"));
}

#[cfg(feature = "test-utils")]
#[test]
fn open_full_disk_access_settings_command_uses_safe_test_utils_fallback() {
    let error = commands::open_full_disk_access_settings()
        .expect_err("test-utils should block opening System Settings");

    assert!(error.contains("Failed to open Full Disk Access settings"));
    assert!(error.contains("unsupported"));
}

#[cfg(feature = "test-utils")]
#[test]
fn file_clipboard_commands_are_safe_noops_under_test_utils() {
    commands::write_file_clipboard(WriteFileClipboardRequest {
        mode: FileClipboardMode::Copy,
        paths: vec!["C:\\fixture\\Report.txt".to_string()],
    })
    .expect("clipboard write");

    let clipboard = commands::read_file_clipboard().expect("clipboard read");
    assert_eq!(clipboard.mode, FileClipboardMode::Copy);
    assert!(clipboard.items.is_empty());

    commands::clear_file_clipboard().expect("clipboard clear");
    commands::noop_dir_patch(axopane_lib::watch::DirPatch {
        tab_id: String::new(),
        path: String::new(),
        reason: String::new(),
        changed: Vec::new(),
        removed: Vec::new(),
    });
    commands::noop_watch_error(String::new(), String::new());
}

#[cfg(feature = "test-utils")]
#[test]
fn file_clipboard_items_carry_the_display_name_of_each_path() {
    // Forward slashes keep the expectation identical on Windows and macOS.
    let items = commands::file_clipboard_items(vec![
        "/fixture/reports/Report.txt".to_string(),
        "/".to_string(),
    ]);

    assert_eq!(items.len(), 2);
    assert_eq!(items[0].path, "/fixture/reports/Report.txt");
    assert_eq!(items[0].name, "Report.txt");
    assert_eq!(items[1].name, "/");
}

#[cfg(feature = "test-utils")]
#[test]
fn pasting_clipboard_content_never_reads_the_real_clipboard_under_test_utils() {
    let fixture = TempTree::new();

    let pasted = commands::paste_clipboard_content(PasteClipboardContentRequest {
        destination_dir: path_text(fixture.root()),
    })
    .expect("paste clipboard content");

    assert!(pasted.is_none());
    let created_items = std::fs::read_dir(fixture.root()).expect("read folder");
    assert_eq!(created_items.count(), 0);
}

#[test]
fn saving_clipboard_content_names_the_folder_it_could_not_write_to() {
    let fixture = TempTree::new();
    let missing_folder = path_text(&fixture.root().join("missing"));

    let error = commands::save_clipboard_content(
        &PasteClipboardContentRequest {
            destination_dir: missing_folder.clone(),
        },
        Some(PastedContent::Text("notes".to_string())),
    )
    .expect_err("missing folder");

    assert!(error.contains("Failed to paste into"));
    assert!(error.contains(&missing_folder));
}

#[cfg(feature = "test-utils")]
#[test]
fn file_clipboard_command_rejects_blank_paths_before_touching_os_apis() {
    let error = commands::write_file_clipboard(WriteFileClipboardRequest {
        mode: FileClipboardMode::Move,
        paths: vec!["   ".to_string()],
    })
    .expect_err("blank clipboard path");

    assert!(error.contains("Failed to update OS clipboard"));
    assert!(error.contains("must not be empty"));
}

#[test]
fn open_path_command_reports_missing_path_before_launching() {
    let fixture = TempTree::new();
    let missing = fixture.join("missing.txt");

    let error = commands::open_path(OpenPathRequest {
        path: path_text(&missing),
    })
    .expect_err("missing path");

    assert!(error.contains("Failed to open"));
}

#[test]
fn list_tree_children_command_surfaces_errors_as_strings() {
    let fixture = TempTree::new();
    let missing = fixture.join("missing");

    let error = commands::list_tree_children(ListTreeChildrenRequest {
        path: path_text(&missing),
        show_hidden: false,
    })
    .expect_err("missing tree path");

    assert!(error.contains("Failed to load tree children"));
}

#[test]
fn request_visible_item_counts_records_batched_events_under_test_utils() {
    let fixture = TempTree::new();
    let child = fixture.dir("child");
    fixture.write("child/seed.txt", b"x");

    let app = build_mock_app(
        mock_builder()
            .manage(ItemCountService::default())
            .manage(Arc::new(DirectorySessionService::default())),
    );
    commands::request_visible_item_counts(
        VisibleItemCountsRequest {
            context: ItemCountRequestContext {
                pane_id: LEFT_PANE.to_string(),
                tab_id: LEFT_TAB.to_string(),
                request_id: 10,
                path: fixture.root_text(),
            },
            paths: vec![path_text(&child)],
        },
        app.state::<ItemCountService>(),
        app.state::<Arc<DirectorySessionService>>(),
    );

    let events = app.state::<ItemCountService>().take_test_events();
    assert_eq!(events.len(), 1);
    assert!(events[0].done);
    assert_eq!(events[0].results[0].item_count, Some(1));
}

#[test]
fn sort_active_items_returns_ready_result_with_request_context() {
    let fixture = TempTree::new();
    fixture.write("many/a.txt", b"a");
    fixture.write("many/b.txt", b"b");
    fixture.write("few/a.txt", b"a");

    let app = build_mock_app(
        mock_builder()
            .manage(ItemCountService::default())
            .manage(Arc::new(DirectorySessionService::default())),
    );
    let response = commands::sort_active_items(
        ActiveItemsSortRequest {
            context: ItemCountRequestContext {
                pane_id: LEFT_PANE.to_string(),
                tab_id: LEFT_TAB.to_string(),
                request_id: 11,
                path: fixture.root_text(),
            },
            sort_direction: SortDirection::Desc,
            filter: String::new(),
            show_hidden: true,
        },
        app.state::<ItemCountService>(),
        app.state::<Arc<DirectorySessionService>>(),
    )
    .expect("sort active items");

    let ActiveItemsSortResponse::Ready(ready) = response else {
        panic!("expected ready result");
    };
    assert_eq!(ready.context.request_id, 11);
    assert_eq!(
        ready
            .entries
            .iter()
            .map(|entry| (&entry.name, entry.item_count))
            .collect::<Vec<_>>(),
        vec![
            (&"many".to_string(), Some(2)),
            (&"few".to_string(), Some(1))
        ]
    );
}
