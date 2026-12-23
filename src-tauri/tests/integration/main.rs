#![warn(clippy::as_conversions)]

pub mod directory_session {
    pub mod model {
        pub use axopane_lib::directory_session::model::*;
    }
}

pub mod error_text {
    pub use axopane_lib::error_text::*;
}

pub mod fs {
    pub use axopane_lib::fs::*;
}

pub mod ipc {
    pub mod types {
        pub use axopane_lib::ipc::types::*;
    }
}

pub mod resource_coordinator {
    pub use axopane_lib::resource_coordinator::*;
}

pub mod traversal {
    pub use axopane_lib::traversal::*;
}

pub mod volumes {
    pub use axopane_lib::volumes::*;
}

#[cfg(windows)]
pub mod win32 {
    pub use axopane_lib::win32::*;
}

pub mod common;

pub mod app_picker_bundle_integration;
pub mod app_picker_command_integration;
pub mod app_picker_icns_integration;
pub mod app_picker_scan_integration;
pub mod app_window_config_integration;
pub mod apphandle_smoke_integration;
pub mod archive_zip_integration;
pub mod fs_helpers_integration;
pub mod fs_icons_integration;
pub mod fs_listing_integration;
pub mod fs_mutation_edges_integration;
pub mod fs_mutations_integration;
pub mod ipc_command_services_integration;
pub mod ipc_contract_integration;
pub mod ipc_execution_matrix_integration;
pub mod ipc_icon_batch_integration;
pub mod ipc_state_manager_integration;
pub mod ipc_stateful_integration;
pub mod ipc_thumbnail_integration;
pub mod ipc_wry_commands_integration;
pub mod item_counts_integration;
pub mod launch_open_path_integration;
pub mod lib_root_integration;
pub mod listing_session_integration;
pub mod logging_commands_integration;
pub mod logging_format_integration;
pub mod logging_frontend_integration;
pub mod logging_panic_integration;
pub mod logging_writer_integration;
pub mod native_drag_integration;
pub mod native_menu_cache_integration;
pub mod native_menu_canonical_integration;
pub mod native_menu_contract_integration;
pub mod native_menu_helper_integration;
pub mod native_menu_modern_integration;
pub mod native_menu_provider_integration;
pub mod native_menu_warm_integration;
pub mod native_menu_windows_stub_integration;
pub mod ops_helpers_integration;
pub mod ops_merge_replace_integration;
pub mod ops_private_integration;
pub mod ops_queue_integration;
pub use ops_private_integration::ops_single_file_progress_throttle_integration;
pub mod ops_state_methods_integration;
pub mod ops_status_transitions_integration;
pub mod pasted_content_integration;
pub mod path_text_integration;
pub mod persist_defaults_integration;
pub mod persist_storage_integration;
pub mod pixels_integration;
pub mod reconcile_coordinator_integration;
pub mod resource_coordinator_integration;
pub mod resource_coordinator_parallelism_integration;
pub mod search_commands_integration;
pub mod search_everything_plan_integration;
pub mod search_everything_strategy_integration;
pub mod search_file_scan_integration;
pub mod search_matcher_integration;
pub mod search_path_style_integration;
pub mod search_prefilter_integration;
pub mod search_query_parse_integration;
pub mod search_rank_integration;
pub mod search_results_integration;
pub mod search_segment_scan_integration;
pub mod search_service_integration;
pub mod search_tree_scan_integration;
pub mod size_everything_run_query_integration;
#[cfg(target_os = "macos")]
pub mod size_fast_walk_integration;
#[cfg(target_os = "macos")]
pub mod size_index_exclusions_integration;
#[cfg(target_os = "macos")]
mod size_index_graft_service_integration;
pub mod size_index_names_block_integration;
pub mod size_index_names_file_integration;
#[cfg(target_os = "macos")]
pub mod size_index_names_service_integration;
pub mod size_index_names_signature_integration;
pub mod size_index_names_store_integration;
pub mod size_index_persist_integration;
#[cfg(target_os = "macos")]
pub mod size_index_scope_integration;
pub mod size_index_segment_builder_integration;
mod size_index_segment_rewrite_integration;
pub mod size_index_segment_spill_integration;
#[cfg(target_os = "macos")]
pub mod size_index_service_integration;
#[cfg(target_os = "macos")]
pub mod size_index_storage_integration;
mod size_index_tree_graft_integration;
pub mod size_index_tree_integration;
pub mod size_index_tree_segment_integration;
pub mod size_manual_integration;
pub mod size_scheduler_integration;
pub mod thumbnail_cache_integration;
pub mod thumbnail_provider_integration;
pub mod thumbnail_request_integration;
pub mod thumbnail_scheduler_integration;
pub mod thumbnail_service_integration;
pub mod transfer_capabilities_integration;
pub mod trash_batch_correlation_integration;
pub mod trash_bin_integration;
pub mod trash_command_transaction_integration;
pub mod trash_dsstore_integration;
pub mod trash_fake_edges_integration;
pub mod trash_fake_integration;
pub mod trash_ipc_integration;
pub mod traversal_integration;
pub mod volume_registry_integration;
pub mod volume_registry_snapshot_transitions_integration;
pub mod volumes_eject_integration;
pub mod volumes_enumeration_integration;
pub mod volumes_monitor_integration;
pub mod watch_helpers_integration;
pub mod watch_item_counts_integration;
pub mod watch_patch_integration;
pub mod watch_private_integration;
pub mod watch_runtime_integration;
pub mod watch_service_integration;
pub mod window_chrome_integration;
