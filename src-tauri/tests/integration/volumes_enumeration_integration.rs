use std::path::Path;

use crate::common::platform::{FILESYSTEM_ROOT, FIXTURE_NETWORK_ROOT, FIXTURE_REMOVABLE_ROOT};
use axopane_lib::volumes::{
    MountEntry, VolumeInfo, add_network_mount_if_missing, list_volumes, path_is_network,
};

const FIXTURE_VOLUME_COUNT: usize = 3;

fn assert_windows_fixture_volumes(volumes: &[VolumeInfo]) {
    assert_eq!(volumes[0].mount_root, FILESYSTEM_ROOT);
    assert_eq!(volumes[0].label, "Fixture Windows");
    assert!(!volumes[0].is_network);
    assert!(!volumes[0].is_removable);
    assert_eq!(volumes[1].mount_root, FIXTURE_REMOVABLE_ROOT);
    assert!(!volumes[1].is_network);
    assert!(volumes[1].is_removable);
    assert_eq!(volumes[2].mount_root, FIXTURE_NETWORK_ROOT);
    assert!(volumes[2].is_network);
    assert!(!volumes[2].is_removable);
}

fn assert_posix_fixture_volumes(volumes: &[VolumeInfo]) {
    assert_eq!(volumes[0].mount_root, FILESYSTEM_ROOT);
    assert_eq!(volumes[0].label, "Fixture Root");
    assert!(!volumes[0].is_network);
    assert!(!volumes[0].is_removable);
    assert_eq!(volumes[1].mount_root, FIXTURE_NETWORK_ROOT);
    assert!(volumes[1].is_network);
    assert!(!volumes[1].is_removable);
    assert_eq!(volumes[2].mount_root, FIXTURE_REMOVABLE_ROOT);
    assert!(!volumes[2].is_network);
    assert!(volumes[2].is_removable);
}

fn assert_platform_fixture_volumes(volumes: &[VolumeInfo]) {
    if cfg!(windows) {
        assert_windows_fixture_volumes(volumes);
        return;
    }
    assert_posix_fixture_volumes(volumes);
}

#[test]
fn enumerates_test_fixture_volumes_under_test_utils() {
    let volumes = list_volumes();

    assert_eq!(volumes.len(), FIXTURE_VOLUME_COUNT);
    assert_platform_fixture_volumes(&volumes);

    for volume in &volumes {
        assert!(!volume.mount_root.is_empty());
        assert!(volume.total_bytes >= volume.free_bytes);
    }
}

struct NetworkPathCase {
    network_root: &'static str,
    network_file: &'static str,
    local_file: &'static str,
}

fn platform_network_path_case() -> NetworkPathCase {
    if cfg!(windows) {
        return NetworkPathCase {
            network_root: "\\\\server\\share",
            network_file: "\\\\server\\share\\folder\\file.txt",
            local_file: "C:\\Users\\Omega\\file.txt",
        };
    }
    NetworkPathCase {
        network_root: "/Volumes/team",
        network_file: "/Volumes/team/project/file.txt",
        local_file: "/Users/omega/file.txt",
    }
}

#[test]
fn path_is_network_matches_longest_mount_root_across_platform_styles() {
    let network_paths = platform_network_path_case();
    let volumes = vec![
        VolumeInfo {
            mount_root: network_paths.network_root.to_string(),
            label: "network".to_string(),
            total_bytes: 0,
            free_bytes: 0,
            is_network: true,
            is_removable: false,
        },
        VolumeInfo {
            mount_root: FILESYSTEM_ROOT.to_string(),
            label: "local".to_string(),
            total_bytes: 0,
            free_bytes: 0,
            is_network: false,
            is_removable: false,
        },
    ];

    assert!(path_is_network(
        Path::new(network_paths.network_file),
        &volumes
    ));
    assert!(!path_is_network(
        Path::new(network_paths.local_file),
        &volumes
    ));
}

#[test]
fn adds_missing_network_mounts_from_filesystem_type() {
    let mut volumes = vec![VolumeInfo {
        mount_root: "/".to_string(),
        label: "Fixture Root".to_string(),
        total_bytes: 1_000,
        free_bytes: 500,
        is_network: false,
        is_removable: false,
    }];

    assert!(add_network_mount_if_missing(
        &mut volumes,
        &MountEntry {
            mount_root: "/Volumes/team-share/".to_string(),
            file_system: "smbfs".to_string(),
            total_bytes: 2_000,
            free_bytes: 1_500,
        },
    ));
    assert!(add_network_mount_if_missing(
        &mut volumes,
        &MountEntry {
            mount_root: "/Volumes/build-cache".to_string(),
            file_system: "nfs".to_string(),
            total_bytes: 3_000,
            free_bytes: 2_500,
        },
    ));

    let mount_roots: Vec<&str> = volumes
        .iter()
        .map(|volume| volume.mount_root.as_str())
        .collect();
    assert_eq!(
        mount_roots,
        vec![
            volumes[0].mount_root.as_str(),
            "/Volumes/team-share",
            "/Volumes/build-cache",
        ]
    );
    assert_eq!(volumes[1].label, "team-share");
    assert!(volumes[1].is_network);
    assert!(!volumes[1].is_removable);
    assert_eq!(volumes[2].label, "build-cache");
    assert!(volumes[2].is_network);
}

#[test]
fn skips_duplicate_or_local_supplemental_mounts() {
    let mut volumes = vec![VolumeInfo {
        mount_root: "/Volumes/team-share".to_string(),
        label: "Team Share".to_string(),
        total_bytes: 2_000,
        free_bytes: 1_500,
        is_network: true,
        is_removable: false,
    }];

    assert!(!add_network_mount_if_missing(
        &mut volumes,
        &MountEntry {
            mount_root: "/Volumes/team-share/".to_string(),
            file_system: "smbfs".to_string(),
            total_bytes: 2_000,
            free_bytes: 1_500,
        },
    ));
    assert!(!add_network_mount_if_missing(
        &mut volumes,
        &MountEntry {
            mount_root: "/Volumes/local".to_string(),
            file_system: "apfs".to_string(),
            total_bytes: 2_000,
            free_bytes: 1_500,
        },
    ));

    let remaining_roots: Vec<&str> = volumes
        .iter()
        .map(|volume| volume.mount_root.as_str())
        .collect();
    assert_eq!(remaining_roots, vec!["/Volumes/team-share"]);
}
