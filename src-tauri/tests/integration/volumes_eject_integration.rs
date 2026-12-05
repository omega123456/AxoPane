use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::EjectVolumeRequest;

use crate::common::platform::FIXTURE_REMOVABLE_ROOT;

#[test]
fn eject_volume_is_unsupported_under_test_utils_for_a_removable_fixture() {
    let status = commands::eject_volume(EjectVolumeRequest {
        mount_root: FIXTURE_REMOVABLE_ROOT.to_string(),
    })
    .expect("eject volume");

    assert!(!status.handled);
    assert_eq!(status.message.as_deref(), Some("unsupported"));
}

#[test]
fn eject_volume_is_unsupported_under_test_utils_for_an_arbitrary_mount_root() {
    let status = commands::eject_volume(EjectVolumeRequest {
        mount_root: "not-a-real-mount-root".to_string(),
    })
    .expect("eject volume");

    assert!(!status.handled);
    assert_eq!(status.message.as_deref(), Some("unsupported"));
}
