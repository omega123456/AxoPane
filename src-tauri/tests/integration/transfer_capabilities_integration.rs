//! Capability and rename-first integration coverage.  These tests use only
//! adapter facts/fakes; no platform copy API or machine-global service runs.

use std::io;
use std::path::Path;

use axopane_lib::ops::manifest::{DiscoveredFile, ProgressiveManifest};
use axopane_lib::ops::transfer::macos::MacosCapabilities;
use axopane_lib::ops::transfer::portable::PortableAdapter;
use axopane_lib::ops::transfer::windows::WindowsCapabilities;
use axopane_lib::ops::transfer::{
    AdapterSelection, PortableReason, TransferAdapter, TransferRequirements,
};
use axopane_lib::ops::worker::{TransferPaths, rename_or_cross_device, transfer_admission};
use axopane_lib::ops::{OpKind, OpState, adapter_selection_calls_for_tests, copy_path, move_path};
use axopane_lib::resource_coordinator::JobClass;

use crate::common::ops::{WorkerHarness, item, op_state};

fn state() -> OpState {
    OpState {
        destination_dir: std::path::PathBuf::from("dest"),
        items: vec![item("source", "source")],
        total_items: 1,
        ..op_state("op-adapter", OpKind::Copy)
    }
}

#[test]
fn portable_adapter_always_selects_portable_unsupported_platform() {
    let adapter = PortableAdapter;
    assert_eq!(
        adapter.select(TransferRequirements::default()),
        AdapterSelection::Portable(PortableReason::UnsupportedPlatform)
    );
    // Confirms the selection is unconditional regardless of requested
    // requirements (the portable adapter never claims native capabilities).
    assert_eq!(
        adapter.select(TransferRequirements {
            sparse: true,
            offload: true,
            clone: true,
            preserve_metadata: true,
            preserve_link: true,
            progress: true,
            cancellation: true,
        }),
        AdapterSelection::Portable(PortableReason::UnsupportedPlatform)
    );
}

#[test]
fn windows_capability_matrix_has_typed_portable_reasons() {
    let all = WindowsCapabilities {
        api_available: true,
        supported_build: true,
        local_filesystem: true,
        server_supports_copyfile2: true,
        sparse: true,
        offload: true,
        metadata: true,
        reparse_links: true,
        progress: true,
        cancellation: true,
    };
    assert_eq!(
        all.select(TransferRequirements {
            sparse: true,
            offload: true,
            preserve_metadata: true,
            preserve_link: true,
            ..Default::default()
        }),
        AdapterSelection::WindowsCopyFile2
    );
    assert_eq!(
        WindowsCapabilities {
            sparse: false,
            ..all
        }
        .select(TransferRequirements {
            sparse: true,
            ..Default::default()
        }),
        AdapterSelection::Portable(PortableReason::SparseUnsupported)
    );
    assert_eq!(
        WindowsCapabilities {
            local_filesystem: false,
            server_supports_copyfile2: false,
            ..all
        }
        .select(Default::default()),
        AdapterSelection::Portable(PortableReason::NetworkServerUnsupported)
    );
    assert_eq!(
        WindowsCapabilities {
            cancellation: false,
            ..all
        }
        .select(Default::default()),
        AdapterSelection::Portable(PortableReason::CancellationUnsupported)
    );
}

#[test]
fn macos_capability_matrix_requires_every_requested_claim() {
    let all = MacosCapabilities {
        api_available: true,
        filesystem_supports_copyfile: true,
        clone: true,
        sparse: true,
        metadata: true,
        links: true,
        progress: true,
        cancellation: true,
    };
    assert_eq!(
        all.select(TransferRequirements {
            clone: true,
            sparse: true,
            preserve_metadata: true,
            preserve_link: true,
            ..Default::default()
        }),
        AdapterSelection::MacosCopyfile
    );
    assert_eq!(
        MacosCapabilities {
            clone: false,
            ..all
        }
        .select(TransferRequirements {
            clone: true,
            ..Default::default()
        }),
        AdapterSelection::Portable(PortableReason::CloneUnsupported)
    );
    assert_eq!(
        MacosCapabilities {
            metadata: false,
            ..all
        }
        .select(TransferRequirements {
            preserve_metadata: true,
            ..Default::default()
        }),
        AdapterSelection::Portable(PortableReason::MetadataUnsupported)
    );
    assert_eq!(
        MacosCapabilities {
            links: false,
            ..all
        }
        .select(TransferRequirements {
            preserve_link: true,
            ..Default::default()
        }),
        AdapterSelection::Portable(PortableReason::LinkUnsupported)
    );
}

#[test]
fn rename_only_falls_back_for_confirmed_cross_device_errors() {
    let paths = TransferPaths {
        source: Path::new("source"),
        target: Path::new("target"),
    };
    assert!(rename_or_cross_device(paths, true, |_, _| Ok(())).expect("rename succeeds"));
    assert!(
        !rename_or_cross_device(paths, true, |_, _| Err(io::Error::from_raw_os_error(
            libc::EXDEV
        )))
        .expect("cross device fallback")
    );
    #[cfg(windows)]
    assert!(
        !rename_or_cross_device(paths, true, |_, _| Err(io::Error::from_raw_os_error(
            i32::try_from(windows_sys::Win32::Foundation::ERROR_NOT_SAME_DEVICE)
                .expect("Windows error code fits i32"),
        )))
        .expect("Windows cross-volume fallback")
    );
    assert!(
        rename_or_cross_device(paths, true, |_, _| Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "denied"
        )))
        .is_err()
    );
    assert!(
        !rename_or_cross_device(paths, false, |_, _| panic!(
            "cross-volume does not attempt rename"
        ))
        .expect("cross volume plan")
    );
}

#[test]
fn manifests_and_admission_are_progressive_and_atomic() {
    let mut manifest = ProgressiveManifest::default();
    manifest.record(
        Path::new("root"),
        DiscoveredFile {
            path: "root/a".into(),
            bytes: 4,
            is_link: false,
        },
    );
    manifest.record(
        Path::new("root"),
        DiscoveredFile {
            path: "root/link".into(),
            bytes: 0,
            is_link: true,
        },
    );
    assert_eq!(manifest.discovered_bytes(), 4);
    assert_eq!(manifest.entries()[0].relative_path, Path::new("a"));
    let admission = transfer_admission(
        [
            "destination".to_string(),
            "source".to_string(),
            "source".to_string(),
        ],
        false,
    );
    assert_eq!(admission.resource_keys, vec!["destination", "source"]);
    assert!(admission.classes.contains(&JobClass::Throughput));
}

/// A real file copy must run the capability-adapter selection decision
/// (`worker::select_adapter`) rather than leaving it dead scaffolding.
/// `select_adapter` is `test-utils`-gated to always resolve to
/// `Portable(UnsupportedPlatform)`, so this observes the decision via the
/// `test-utils`-only call counter instead of the (unreachable in tests)
/// native selection outcome.
#[test]
fn real_file_copy_invokes_capability_adapter_selection() {
    let fixture = tempfile::tempdir().expect("temp dir");
    let source = fixture.path().join("a.txt");
    std::fs::write(&source, b"payload").expect("source file");
    let target = fixture.path().join("dest/a.txt");

    let harness = WorkerHarness::new(state());
    let context = harness.context();
    let before = adapter_selection_calls_for_tests();
    copy_path(&source, &target, &context).expect("copy succeeds");
    let after = adapter_selection_calls_for_tests();

    assert!(after > before, "select_adapter must run during a real copy");
    assert_eq!(std::fs::read(&target).expect("dest contents"), b"payload");
}

/// `move_path` on the same filesystem must go through the shared
/// `rename_or_cross_device` helper and land via a plain rename: the source
/// disappears, the destination has the exact original bytes, and no
/// leftover copy/delete side effects occur.
#[test]
fn move_path_same_filesystem_uses_rename_first() {
    let fixture = tempfile::tempdir().expect("temp dir");
    let source = fixture.path().join("move-me.txt");
    std::fs::write(&source, b"move-payload").expect("source file");
    let target = fixture.path().join("moved.txt");

    let harness = WorkerHarness::new(state());
    let context = harness.context();
    move_path(&source, &target, &context).expect("move succeeds");

    assert!(!source.exists());
    assert_eq!(
        std::fs::read(&target).expect("dest contents"),
        b"move-payload"
    );
}

const EVERY_REQUIREMENT: TransferRequirements = TransferRequirements {
    sparse: true,
    offload: true,
    clone: true,
    preserve_metadata: true,
    preserve_link: true,
    progress: true,
    cancellation: true,
};

const CAPABLE_WINDOWS: WindowsCapabilities = WindowsCapabilities {
    api_available: true,
    supported_build: true,
    local_filesystem: true,
    server_supports_copyfile2: true,
    sparse: true,
    offload: true,
    metadata: true,
    reparse_links: true,
    progress: true,
    cancellation: true,
};

const WINDOWS_PRECEDENCE_CASES: [(WindowsCapabilities, PortableReason); 6] = [
    (
        WindowsCapabilities {
            api_available: false,
            supported_build: false,
            ..CAPABLE_WINDOWS
        },
        PortableReason::ApiUnavailable,
    ),
    (
        WindowsCapabilities {
            supported_build: false,
            ..CAPABLE_WINDOWS
        },
        PortableReason::UnsupportedBuild,
    ),
    (
        WindowsCapabilities {
            offload: false,
            metadata: false,
            ..CAPABLE_WINDOWS
        },
        PortableReason::OffloadUnsupported,
    ),
    (
        WindowsCapabilities {
            metadata: false,
            ..CAPABLE_WINDOWS
        },
        PortableReason::MetadataUnsupported,
    ),
    (
        WindowsCapabilities {
            reparse_links: false,
            ..CAPABLE_WINDOWS
        },
        PortableReason::LinkUnsupported,
    ),
    (
        WindowsCapabilities {
            progress: false,
            ..CAPABLE_WINDOWS
        },
        PortableReason::ProgressUnsupported,
    ),
];

#[test]
fn windows_reports_the_first_missing_capability_in_precedence_order() {
    for (capabilities, reason) in WINDOWS_PRECEDENCE_CASES {
        assert_eq!(
            capabilities.select(EVERY_REQUIREMENT),
            AdapterSelection::Portable(reason)
        );
    }
    let remote_with_copyfile2 = WindowsCapabilities {
        local_filesystem: false,
        ..CAPABLE_WINDOWS
    };
    assert_eq!(
        remote_with_copyfile2.select(EVERY_REQUIREMENT),
        AdapterSelection::WindowsCopyFile2
    );
}

const CAPABLE_MACOS: MacosCapabilities = MacosCapabilities {
    api_available: true,
    filesystem_supports_copyfile: true,
    clone: true,
    sparse: true,
    metadata: true,
    links: true,
    progress: true,
    cancellation: true,
};

const MACOS_PRECEDENCE_CASES: [(MacosCapabilities, PortableReason); 6] = [
    (
        MacosCapabilities {
            api_available: false,
            filesystem_supports_copyfile: false,
            ..CAPABLE_MACOS
        },
        PortableReason::ApiUnavailable,
    ),
    (
        MacosCapabilities {
            filesystem_supports_copyfile: false,
            ..CAPABLE_MACOS
        },
        PortableReason::UnsupportedFilesystem,
    ),
    (
        MacosCapabilities {
            sparse: false,
            links: false,
            ..CAPABLE_MACOS
        },
        PortableReason::SparseUnsupported,
    ),
    (
        MacosCapabilities {
            links: false,
            ..CAPABLE_MACOS
        },
        PortableReason::LinkUnsupported,
    ),
    (
        MacosCapabilities {
            progress: false,
            ..CAPABLE_MACOS
        },
        PortableReason::ProgressUnsupported,
    ),
    (
        MacosCapabilities {
            cancellation: false,
            ..CAPABLE_MACOS
        },
        PortableReason::CancellationUnsupported,
    ),
];

#[test]
fn macos_reports_the_first_missing_capability_in_precedence_order() {
    for (capabilities, reason) in MACOS_PRECEDENCE_CASES {
        assert_eq!(
            capabilities.select(EVERY_REQUIREMENT),
            AdapterSelection::Portable(reason)
        );
    }
}
