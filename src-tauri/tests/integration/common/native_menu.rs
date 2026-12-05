use axopane_lib::native_menu::types::{LoadNativeMenuRequest, NativeMenuTargetKind};

pub const FIXTURE_FOLDER: &str = "C:\\fixture";
pub const FIXTURE_FILE: &str = "C:\\fixture\\report.txt";
pub const FIXTURE_NOTES_FILE: &str = "C:\\fixture\\notes.txt";
pub const FIXTURE_DOCS_FOLDER: &str = "C:\\fixture\\docs";
const WINDOWS_SEPARATOR: char = '\\';

fn parent_of(path: &str) -> String {
    path.rsplit_once(WINDOWS_SEPARATOR)
        .map(|(parent, _)| parent.to_string())
        .unwrap_or_default()
}

fn single_target_request(
    request_id: &str,
    target_kind: NativeMenuTargetKind,
    path: &str,
) -> LoadNativeMenuRequest {
    LoadNativeMenuRequest {
        request_id: request_id.to_string(),
        target_kind,
        target_path: Some(path.to_string()),
        folder_path: Some(parent_of(path)),
        selected_paths: vec![path.to_string()],
    }
}

pub fn file_request(request_id: &str, path: &str) -> LoadNativeMenuRequest {
    single_target_request(request_id, NativeMenuTargetKind::File, path)
}

pub fn folder_request(request_id: &str, path: &str) -> LoadNativeMenuRequest {
    single_target_request(request_id, NativeMenuTargetKind::Folder, path)
}
