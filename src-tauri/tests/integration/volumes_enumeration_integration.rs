use crate::common::FIXTURE_NETWORK_ROOT;
use axopane_lib::volumes::{
    MountEntry, VolumeInfo, add_network_mount_if_missing, list_volumes, path_is_network,
};

#[test]
fn enumerates_test_fixture_volumes_under_test_utils() {
    let volumes = list_volumes();

    if cfg!(windows) {
        assert_eq!(volumes.len(), 3);
        assert_eq!(volumes[0].mount_root, "C:\\");
        assert_eq!(volumes[0].label, "Fixture Windows");
        assert!(!volumes[0].is_network);
        assert!(!volumes[0].is_removable);
        assert_eq!(volumes[1].mount_root, "D:\\");
        assert!(!volumes[1].is_network);
        assert!(volumes[1].is_removable);
        assert_eq!(volumes[2].mount_root, FIXTURE_NETWORK_ROOT);
        assert!(volumes[2].is_network);
        assert!(!volumes[2].is_removable);
    } else {
        assert_eq!(volumes.len(), 3);
        assert_eq!(volumes[0].mount_root, "/");
        assert_eq!(volumes[0].label, "Fixture Root");
        assert!(!volumes[0].is_network);
        assert!(!volumes[0].is_removable);
        assert_eq!(volumes[1].mount_root, FIXTURE_NETWORK_ROOT);
        assert!(volumes[1].is_network);
        assert!(!volumes[1].is_removable);
        assert_eq!(volumes[2].mount_root, "/Volumes/Untitled");
        assert!(!volumes[2].is_network);
        assert!(volumes[2].is_removable);
    }

    for volume in &volumes {
        assert!(!volume.mount_root.is_empty());
        assert!(volume.total_bytes >= volume.free_bytes);
    }
}

#[test]
fn path_is_network_matches_longest_mount_root_across_platform_styles() {
    let volumes = vec![
        VolumeInfo {
            mount_root: if cfg!(windows) {
                "\\\\server\\share".to_string()
            } else {
                "/Volumes/team".to_string()
            },
            label: "network".to_string(),
            total_bytes: 0,
            free_bytes: 0,
            is_network: true,
            is_removable: false,
        },
        VolumeInfo {
            mount_root: if cfg!(windows) {
                "C:\\".to_string()
            } else {
                "/".to_string()
            },
            label: "local".to_string(),
            total_bytes: 0,
            free_bytes: 0,
            is_network: false,
            is_removable: false,
        },
    ];

    if cfg!(windows) {
        assert!(path_is_network(
            std::path::Path::new("\\\\server\\share\\folder\\file.txt"),
            &volumes
        ));
        assert!(!path_is_network(
            std::path::Path::new("C:\\Users\\Omega\\file.txt"),
            &volumes
        ));
    } else {
        assert!(path_is_network(
            std::path::Path::new("/Volumes/team/project/file.txt"),
            &volumes
        ));
        assert!(!path_is_network(
            std::path::Path::new("/Users/omega/file.txt"),
            &volumes
        ));
    }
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
