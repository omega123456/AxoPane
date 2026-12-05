//! The `read_logs` / `set_log_level` IPC commands and the shared
//! `apply_log_level` core (level applied to the live logger and persisted).

use std::sync::Arc;

use axopane_lib::ipc::commands::{apply_log_level, read_logs, set_log_level};
use axopane_lib::ipc::types::SetLogLevelRequest;
use axopane_lib::logging::{
    FileLogger, LogLevel, LogMessage, LoggingState, current_local_date, daily_log_file_name,
    format_log_line,
};
use axopane_lib::persist::PersistenceState;
use tauri::Manager;
use tauri::test::mock_builder;

use crate::common::fs_fixtures::TempTree;
use crate::common::ipc_harness::{MockApp, build_mock_app};

struct LoggingFixture {
    log_dir: TempTree,
    _config_dir: TempTree,
    logger: Arc<FileLogger>,
    app: MockApp,
}

fn build_fixture() -> LoggingFixture {
    let log_dir = TempTree::new();
    let config_dir = TempTree::new();
    let logger = FileLogger::new(log_dir.root(), LogLevel::Info).expect("logger");
    let persistence = PersistenceState::load(config_dir.root()).expect("persistence");
    let logging = LoggingState {
        dir: log_dir.root().to_path_buf(),
        logger: Arc::clone(&logger),
    };
    let app = build_mock_app(mock_builder().manage(logging).manage(persistence));

    LoggingFixture {
        log_dir,
        _config_dir: config_dir,
        logger,
        app,
    }
}

#[test]
fn apply_log_level_updates_logger_and_persists_config() {
    let log_dir = TempTree::new();
    let config_dir = TempTree::new();
    let logger = FileLogger::new(log_dir.root(), LogLevel::Info).expect("logger");
    let persistence = PersistenceState::load(config_dir.root()).expect("persistence");

    apply_log_level(&persistence.config, &logger, LogLevel::Debug);

    assert_eq!(logger.level(), LogLevel::Debug);
    assert_eq!(persistence.config.current().log_level, "debug");
}

#[test]
fn read_logs_returns_current_day_entries() {
    let fixture = build_fixture();
    let today = current_local_date();
    let line = format_log_line(
        "2026-06-30T00:00:00Z",
        LogMessage {
            level: LogLevel::Info,
            target: "core",
            message: "hello",
        },
    );
    fixture
        .log_dir
        .write(&daily_log_file_name(today), format!("{line}\n"));

    let entries = read_logs(fixture.app.state::<LoggingState>());
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].message, "hello");
}

#[test]
fn set_log_level_command_applies_and_rejects_invalid() {
    let fixture = build_fixture();

    set_log_level(
        SetLogLevelRequest {
            level: "debug".to_string(),
        },
        fixture.app.state::<LoggingState>(),
        fixture.app.state::<PersistenceState>(),
    )
    .expect("set level");
    assert_eq!(fixture.logger.level(), LogLevel::Debug);
    assert_eq!(
        fixture
            .app
            .state::<PersistenceState>()
            .config
            .current()
            .log_level,
        "debug"
    );

    let error = set_log_level(
        SetLogLevelRequest {
            level: "verbose".to_string(),
        },
        fixture.app.state::<LoggingState>(),
        fixture.app.state::<PersistenceState>(),
    )
    .expect_err("invalid level rejected");
    assert!(error.contains("verbose"));
}
