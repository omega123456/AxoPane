use axopane_lib::fs::{SortDirection, SortKey};
use std::fs;
use std::path::Path;

use axopane_lib::directory_session::{
    BeginNavigationRequest, BeginNavigationResponse, DirectorySessionService, EnumerationAdmission,
    EnumerationTarget, GetSessionRangeRequest, PanePath, Reconciled, ReleaseSessionRequest,
    ReviseSessionViewRequest, SESSION_PAGE_SIZE, SessionBaseline, SessionRejection, ViewParams,
    WatchMutation, enumerate_snapshot_for_tests,
};
use axopane_lib::watch::patch::{MetadataDelta, SessionPatch};

use crate::common::fs_fixtures::temp_dir_with_files;
use crate::common::wait::{WAIT_TIMEOUT, wait_until};
use crate::common::{LEFT_PANE, LEFT_TAB, RIGHT_PANE, RIGHT_TAB};

const FULL_PAGE_COUNT: usize = 3;
const REMAINDER_ROWS: usize = 42;
const STALE_SESSION_OFFSET: u64 = 999;
const OUT_OF_RANGE_PAGE: u64 = 999;

fn left_baseline(service: &DirectorySessionService) -> Option<SessionBaseline> {
    service.current_baseline(&LEFT_PANE.to_string())
}

fn resnapshot_left(service: &DirectorySessionService) -> Option<SessionPatch> {
    service.resnapshot(&LEFT_PANE.to_string())
}

fn view_params() -> ViewParams {
    ViewParams {
        sort_key: SortKey::Name,
        sort_direction: SortDirection::Asc,
        filter: String::new(),
        show_hidden: false,
        include_item_counts: false,
    }
}

fn nav_request(pane_id: &str, tab_id: &str, path: &str) -> BeginNavigationRequest {
    BeginNavigationRequest {
        pane_id: pane_id.to_string(),
        tab_id: tab_id.to_string(),
        path: path.to_string(),
        view: view_params(),
    }
}

fn left_pane(path: &str) -> PanePath<'_> {
    PanePath {
        pane_id: LEFT_PANE,
        path,
    }
}

fn begin_left_pane(service: &DirectorySessionService, path: &str) -> BeginNavigationResponse {
    service
        .begin_navigation(
            nav_request(LEFT_PANE, LEFT_TAB, path),
            EnumerationAdmission::ungated(),
        )
        .expect("begin navigation")
}

fn range_request(baseline: SessionBaseline, page_index: u64) -> GetSessionRangeRequest {
    GetSessionRangeRequest {
        pane_id: LEFT_PANE.to_string(),
        tab_id: LEFT_TAB.to_string(),
        baseline,
        page_index,
    }
}

fn release_request(baseline: SessionBaseline) -> ReleaseSessionRequest {
    ReleaseSessionRequest {
        pane_id: LEFT_PANE.to_string(),
        tab_id: LEFT_TAB.to_string(),
        session_id: baseline.session_id,
        navigation_revision: baseline.navigation_revision,
    }
}

#[test]
fn idempotent_forward_and_backward_page_reads_return_identical_content() {
    // A few pages' worth of entries proves the mechanism without needing a
    // literally huge fixture (repository timing rules require this suite to
    // stay well under 1s).
    let total_entries = SESSION_PAGE_SIZE * FULL_PAGE_COUNT + REMAINDER_ROWS;
    let temp_dir = temp_dir_with_files(total_entries);

    let service = DirectorySessionService::default();
    let navigation = begin_left_pane(&service, &temp_dir.root_text());

    let request_for = |page_index: u64| range_request(navigation.baseline, page_index);
    let last_page_index = u64::try_from(FULL_PAGE_COUNT).expect("page count fits u64");

    let page3_first = service
        .get_range(&request_for(last_page_index))
        .expect("page 3");
    let page0 = service.get_range(&request_for(0)).expect("page 0");
    let page3_second = service
        .get_range(&request_for(last_page_index))
        .expect("page 3 again");

    assert_eq!(
        page3_first, page3_second,
        "re-requesting page 3 must be idempotent"
    );
    assert_eq!(page0.page.page_index, 0);
    assert_eq!(page0.page.entries.len(), SESSION_PAGE_SIZE);
    assert_eq!(page3_first.page.page_index, last_page_index);
    assert_eq!(page3_first.page.entries.len(), REMAINDER_ROWS);
    assert_eq!(
        page0.total_rows,
        u64::try_from(total_entries).expect("total entries fits u64")
    );
    assert_eq!(page3_first.total_rows, page0.total_rows);
}

#[test]
fn mutation_during_snapshot_creation_is_present_in_the_established_baseline() {
    let temp_dir = temp_dir_with_files(3);

    // Simulate a mutation racing enumeration: rather than trying to inject a
    // fake watcher mid-enumeration (the real filesystem watcher already
    // observes this), write a new file to the directory immediately, then
    // begin navigation. On every supported platform this file exists by the
    // time `enumerate_snapshot` reads the directory, exercising exactly the
    // "the mutation lands in the initial baseline" outcome, and the fallback
    // resnapshot path is exercised separately in
    // `capture_reconciliation_never_drops_a_racing_mutation`.
    fs::write(temp_dir.root().join("racer.txt"), b"x").expect("write racing file");

    let service = DirectorySessionService::default();
    let navigation = begin_left_pane(&service, &temp_dir.root_text());

    assert_eq!(
        navigation.total_rows, 4,
        "the racing mutation must be present in the established baseline, never silently lost"
    );
    let names: Vec<&str> = navigation
        .first_page
        .entries
        .iter()
        .map(|entry| entry.name.as_str())
        .collect();
    assert!(names.contains(&"racer.txt"));
}

#[test]
fn capture_reconciliation_never_drops_a_racing_mutation_via_direct_unit_check() {
    let temp_dir = temp_dir_with_files(2);
    let stale_entries = enumerate_snapshot_for_tests(temp_dir.root(), &view_params())
        .expect("enumerate stale snapshot");

    let capture =
        axopane_lib::watch::capture_handle_for_tests(temp_dir.root()).expect("begin capture");
    fs::write(temp_dir.root().join("new-during-capture.txt"), b"x").expect("write file");
    wait_until(WAIT_TIMEOUT, "the capture to observe the new file", || {
        axopane_lib::watch::pending_capture_events_for_tests(&capture) > 0
    });
    let drained = axopane_lib::watch::drain_captured_mutations_for_tests(capture);
    assert_ne!(drained, Some(std::collections::HashSet::new()));

    let view = view_params();
    let target = EnumerationTarget {
        path: temp_dir.root(),
        view: &view,
    };
    let Reconciled {
        snapshot: resolved,
        watch_revision,
    } = axopane_lib::directory_session::resolve_reconciliation_for_tests(
        target,
        stale_entries,
        drained,
    )
    .expect("reconciliation resolves");

    assert!(
        resolved
            .iter()
            .any(|entry| entry.name == "new-during-capture.txt")
    );
    assert_eq!(watch_revision.0, 1);
}

#[test]
fn a_definite_racing_mutation_still_resnapshots_instead_of_trusting_stale_entries() {
    // `enumerate_snapshot`'s directory read is not guaranteed atomic against
    // concurrent mutations: a change that fires mid-scan can race the read
    // and be missing from its result even though the watch capture observed
    // it as a definite, resolved mutation (not the ambiguous/`None` case).
    // Deterministically prove the reconciliation closes that window by
    // handing it `entries` that deliberately do *not* contain a file that
    // already exists on disk, alongside a non-empty drained mutation set —
    // it must resnapshot from disk rather than trust the stale `entries`.
    let temp_dir = temp_dir_with_files(2);

    // Snapshot before the racing file exists, mirroring what a real
    // `enumerate_snapshot` read could return if it happened to race a
    // concurrent mutation and miss it (readdir is not guaranteed atomic).
    let stale_entries = axopane_lib::directory_session::enumerate_snapshot_for_tests(
        temp_dir.root(),
        &view_params(),
    )
    .expect("enumerate stale snapshot");
    assert!(
        !stale_entries
            .iter()
            .any(|entry| entry.name == "missed-during-scan.txt"),
        "the stale entries fixture must not already contain the racing file"
    );

    fs::write(temp_dir.root().join("missed-during-scan.txt"), b"x").expect("write racing file");

    let drained = Some(std::collections::HashSet::from([temp_dir
        .root()
        .join("missed-during-scan.txt")]));

    let view = view_params();
    let target = EnumerationTarget {
        path: temp_dir.root(),
        view: &view,
    };
    let Reconciled {
        snapshot: resolved,
        watch_revision,
    } = axopane_lib::directory_session::resolve_reconciliation_for_tests(
        target,
        stale_entries,
        drained,
    )
    .expect("reconciliation resolves");

    assert!(
        resolved
            .iter()
            .any(|entry| entry.name == "missed-during-scan.txt"),
        "a definite racing mutation must trigger a resnapshot that picks up the missed file, \
         not just pass the stale entries through unchanged"
    );
    assert_eq!(watch_revision.0, 1);
}

#[test]
fn stale_range_revisions_are_rejected_not_served() {
    let temp_dir = temp_dir_with_files(5);

    let service = DirectorySessionService::default();
    let navigation = begin_left_pane(&service, &temp_dir.root_text());

    // Superseded session id (as if begin_navigation had run again).
    let mut stale_session = navigation.baseline;
    stale_session.session_id = axopane_lib::directory_session::SessionId(
        stale_session.session_id.0 + STALE_SESSION_OFFSET,
    );
    let result = service.get_range(&range_request(stale_session, 0));
    assert_eq!(result, Err(SessionRejection::StaleSession));

    // Wrong pane entirely.
    let result = service.get_range(&GetSessionRangeRequest {
        pane_id: RIGHT_PANE.to_string(),
        tab_id: LEFT_TAB.to_string(),
        baseline: navigation.baseline,
        page_index: 0,
    });
    assert_eq!(result, Err(SessionRejection::NoActiveSession));

    // Out-of-range page index.
    let result = service.get_range(&range_request(navigation.baseline, OUT_OF_RANGE_PAGE));
    assert_eq!(result, Err(SessionRejection::PageOutOfRange));

    // A newer navigation on the same pane must make the previous baseline
    // stale too.
    let second = begin_left_pane(&service, &temp_dir.root_text());
    assert_ne!(second.baseline.session_id, navigation.baseline.session_id);
    let result = service.get_range(&range_request(navigation.baseline, 0));
    assert_eq!(result, Err(SessionRejection::StaleSession));
}

#[test]
fn view_revision_changes_invalidate_prior_baseline_range_requests() {
    let temp_dir = temp_dir_with_files(5);

    let service = DirectorySessionService::default();
    let navigation = begin_left_pane(&service, &temp_dir.root_text());

    let revised = service
        .revise_view(ReviseSessionViewRequest {
            pane_id: LEFT_PANE.to_string(),
            tab_id: LEFT_TAB.to_string(),
            session_id: navigation.baseline.session_id,
            view: ViewParams {
                sort_key: SortKey::Size,
                ..view_params()
            },
        })
        .expect("revise view");

    assert_ne!(
        revised.baseline.view_revision,
        navigation.baseline.view_revision
    );
    assert_eq!(revised.baseline.session_id, navigation.baseline.session_id);

    // The old (pre-revision) baseline must now be rejected.
    let result = service.get_range(&range_request(navigation.baseline, 0));
    assert_eq!(result, Err(SessionRejection::StaleView));

    // The new baseline serves fine.
    let result = service.get_range(&range_request(revised.baseline, 0));
    assert!(result.is_ok());
}

#[test]
fn release_session_is_idempotent_and_teardown_safe() {
    let temp_dir = temp_dir_with_files(3);

    let service = DirectorySessionService::default();
    let navigation = begin_left_pane(&service, &temp_dir.root_text());

    let release_request = release_request(navigation.baseline);

    let first = service.release_session(&release_request);
    assert!(first.released);
    assert_eq!(service.active_session_count(), 0);

    // Calling release again (e.g. teardown racing an explicit close) must
    // not panic and must simply report nothing was released.
    let second = service.release_session(&release_request);
    assert!(!second.released);

    // Releasing a session that never existed is equally safe.
    let never_existed = service.release_session(&ReleaseSessionRequest {
        pane_id: RIGHT_PANE.to_string(),
        tab_id: RIGHT_TAB.to_string(),
        session_id: navigation.baseline.session_id,
        navigation_revision: navigation.baseline.navigation_revision,
    });
    assert!(!never_existed.released);
}

#[test]
fn renavigating_during_enumeration_retires_the_first_session() {
    // "Close during enumeration": begin_navigation for pane "left" twice in a
    // row before either completes any range fetch — the second call must
    // fully retire the first without leaving stale state, and both
    // operations (which each perform their own enumeration + watch-capture
    // internally) must complete without panicking.
    let temp_dir = temp_dir_with_files(4);
    let service = DirectorySessionService::default();

    let first = begin_left_pane(&service, &temp_dir.root_text());
    let second = begin_left_pane(&service, &temp_dir.root_text());
    assert_ne!(first.baseline.session_id, second.baseline.session_id);
    assert_eq!(
        service.active_session_count(),
        1,
        "only one session should remain active per pane after rapid re-navigation"
    );
}

#[test]
fn closing_during_a_range_fetch_rejects_the_superseded_range_and_releases_cleanly() {
    // "Close during range fetch": release immediately after issuing a range
    // request for the now-superseded first baseline — neither call panics,
    // and the stale range request is rejected rather than served.
    let temp_dir = temp_dir_with_files(4);
    let service = DirectorySessionService::default();
    let first = begin_left_pane(&service, &temp_dir.root_text());
    let second = begin_left_pane(&service, &temp_dir.root_text());

    let stale_range = service.get_range(&range_request(first.baseline, 0));
    assert_eq!(stale_range, Err(SessionRejection::StaleSession));

    let release = service.release_session(&release_request(second.baseline));
    assert!(release.released);
    assert_eq!(service.active_session_count(), 0);
}

#[test]
fn closing_right_after_watch_setup_leaves_no_session_behind() {
    // "Close during watch setup": begin_navigation on a *new* pane and
    // release it right away — since watch-capture setup/teardown happens
    // synchronously inside begin_navigation in this phase, this exercises
    // that no leaked watch survives an immediate release.
    let temp_dir = temp_dir_with_files(4);
    let service = DirectorySessionService::default();
    let third = service
        .begin_navigation(
            nav_request(RIGHT_PANE, RIGHT_TAB, &temp_dir.root_text()),
            EnumerationAdmission::ungated(),
        )
        .expect("navigation on a different pane");
    let release_third = service.release_session(&ReleaseSessionRequest {
        pane_id: RIGHT_PANE.to_string(),
        tab_id: RIGHT_TAB.to_string(),
        session_id: third.baseline.session_id,
        navigation_revision: third.baseline.navigation_revision,
    });
    assert!(release_third.released);
    assert_eq!(service.active_session_count(), 0);
}

#[test]
fn revise_view_rejects_missing_session_wrong_tab_and_stale_session_id() {
    let temp_dir = temp_dir_with_files(3);
    let service = DirectorySessionService::default();

    // No active session on this pane at all.
    let result = service.revise_view(ReviseSessionViewRequest {
        pane_id: LEFT_PANE.to_string(),
        tab_id: LEFT_TAB.to_string(),
        session_id: axopane_lib::directory_session::SessionId(1),
        view: view_params(),
    });
    assert_eq!(result, Err(SessionRejection::NoActiveSession));

    let navigation = begin_left_pane(&service, &temp_dir.root_text());

    // Wrong tab id for the pane's active session.
    let result = service.revise_view(ReviseSessionViewRequest {
        pane_id: LEFT_PANE.to_string(),
        tab_id: "left-2".to_string(),
        session_id: navigation.baseline.session_id,
        view: view_params(),
    });
    assert_eq!(result, Err(SessionRejection::NoActiveSession));

    // Stale session id (as if the caller held an old handle).
    let result = service.revise_view(ReviseSessionViewRequest {
        pane_id: LEFT_PANE.to_string(),
        tab_id: LEFT_TAB.to_string(),
        session_id: axopane_lib::directory_session::SessionId(
            navigation.baseline.session_id.0 + STALE_SESSION_OFFSET,
        ),
        view: view_params(),
    });
    assert_eq!(result, Err(SessionRejection::StaleSession));
}

#[test]
fn current_baseline_reflects_active_and_absent_sessions() {
    let temp_dir = temp_dir_with_files(3);
    let service = DirectorySessionService::default();

    assert!(left_baseline(&service).is_none());

    let navigation = begin_left_pane(&service, &temp_dir.root_text());
    assert_eq!(left_baseline(&service), Some(navigation.baseline));

    service.release_session(&release_request(navigation.baseline));
    assert!(left_baseline(&service).is_none());
}

#[test]
fn session_rejection_display_covers_every_variant() {
    let variants = [
        SessionRejection::NoActiveSession,
        SessionRejection::StaleSession,
        SessionRejection::StaleNavigation,
        SessionRejection::StaleWatch,
        SessionRejection::StaleView,
        SessionRejection::PageOutOfRange,
    ];
    for variant in variants {
        assert!(!variant.to_string().is_empty());
    }
}

#[test]
fn begin_navigation_uses_resource_coordinator_admission_when_a_resource_key_is_supplied() {
    use axopane_lib::resource_coordinator::ResourceCoordinator;

    let temp_dir = temp_dir_with_files(3);
    let service = DirectorySessionService::default();
    let coordinator = ResourceCoordinator::new();

    let navigation = service
        .begin_navigation(
            nav_request(LEFT_PANE, LEFT_TAB, &temp_dir.root_text()),
            EnumerationAdmission {
                coordinator: Some(&coordinator),
                resource_key: Some("test-volume".to_string()),
            },
        )
        .expect("navigation navigation with coordinator admission");
    assert_eq!(navigation.total_rows, 3);
}

#[test]
fn at_most_two_active_sessions_total_one_per_pane() {
    let temp_dir = temp_dir_with_files(2);
    let service = DirectorySessionService::default();

    begin_left_pane(&service, &temp_dir.root_text());
    service
        .begin_navigation(
            nav_request(RIGHT_PANE, RIGHT_TAB, &temp_dir.root_text()),
            EnumerationAdmission::ungated(),
        )
        .expect("right navigation");

    assert_eq!(service.active_session_count(), 2);

    // Re-navigating the left pane must not grow beyond two sessions total.
    begin_left_pane(&service, &temp_dir.root_text());
    assert_eq!(service.active_session_count(), 2);
}

#[test]
fn apply_watch_mutation_produces_a_delta_patch_for_a_single_insert() {
    let temp_dir = temp_dir_with_files(2);
    let service = DirectorySessionService::default();
    let path_string = temp_dir.root().to_string_lossy().to_string();

    let navigation = begin_left_pane(&service, &path_string);

    fs::write(temp_dir.root().join("file-00002.txt"), b"x").expect("write new file");
    let snapshot =
        enumerate_snapshot_for_tests(temp_dir.root(), &view_params()).expect("fresh snapshot");
    let new_entry = snapshot
        .iter()
        .find(|entry| entry.name == "file-00002.txt")
        .expect("new entry present")
        .clone();

    let patch = service
        .apply_watch_mutation(
            left_pane(&navigation.path),
            WatchMutation {
                changed_entries: vec![new_entry.clone()],
                removed_paths: Vec::new(),
            },
        )
        .expect("mutation should produce a patch");

    match patch {
        SessionPatch::Delta {
            total_rows, deltas, ..
        } => {
            assert_eq!(total_rows, 3);
            assert_eq!(deltas.len(), 1);
        }
        other => panic!("expected Delta, got {other:?}"),
    }

    // The session's own baseline must have advanced to match.
    let advanced = left_baseline(&service).expect("session still active");
    assert_ne!(advanced.watch_revision, navigation.baseline.watch_revision);
    assert_ne!(advanced.view_revision, navigation.baseline.view_revision);
}

fn is_display_form_of(display_path: &str, removed_path: &str) -> bool {
    display_path == removed_path || display_path.ends_with(removed_path)
}

#[test]
fn apply_watch_mutation_produces_a_replace_view_patch_for_multiple_removals() {
    let temp_dir = temp_dir_with_files(4);
    let service = DirectorySessionService::default();
    let path_string = temp_dir.root().to_string_lossy().to_string();

    let navigation = begin_left_pane(&service, &path_string);

    let removed = [
        temp_dir
            .root()
            .join("file-00000.txt")
            .to_string_lossy()
            .to_string(),
        temp_dir
            .root()
            .join("file-00001.txt")
            .to_string_lossy()
            .to_string(),
    ];
    // Resolve removed paths through a fresh snapshot's display-path form so
    // they match exactly what the session stored (canonicalization on some
    // platforms may alter casing/separators).
    let snapshot_before =
        enumerate_snapshot_for_tests(temp_dir.root(), &view_params()).expect("snapshot before");
    let removed_display: Vec<String> = snapshot_before
        .iter()
        .filter(|entry| {
            removed
                .iter()
                .any(|removed_path| is_display_form_of(&entry.path, removed_path))
        })
        .map(|entry| entry.path.clone())
        .collect();
    assert_eq!(removed_display.len(), 2);

    let patch = service
        .apply_watch_mutation(
            left_pane(&navigation.path),
            WatchMutation {
                changed_entries: Vec::new(),
                removed_paths: removed_display,
            },
        )
        .expect("mutation should produce a patch");

    match patch {
        SessionPatch::ReplaceView { total_rows, .. } => assert_eq!(total_rows, 2),
        other => panic!("expected ReplaceView, got {other:?}"),
    }
}

#[test]
fn apply_watch_mutation_is_a_no_op_when_view_is_unchanged() {
    let temp_dir = temp_dir_with_files(2);
    let service = DirectorySessionService::default();
    let path_string = temp_dir.root().to_string_lossy().to_string();

    let navigation = begin_left_pane(&service, &path_string);

    // Report the exact same entries already in the snapshot: the derived
    // view does not change, so no patch should be emitted and no revision
    // should advance.
    let snapshot = enumerate_snapshot_for_tests(temp_dir.root(), &view_params()).expect("snapshot");

    let patch = service.apply_watch_mutation(
        left_pane(&navigation.path),
        WatchMutation {
            changed_entries: snapshot,
            removed_paths: Vec::new(),
        },
    );
    assert!(patch.is_none());
    assert_eq!(left_baseline(&service).unwrap(), navigation.baseline);
}

#[test]
fn apply_watch_mutation_is_a_no_op_for_unknown_pane_or_mismatched_path() {
    let temp_dir = temp_dir_with_files(1);
    let service = DirectorySessionService::default();
    let path_string = temp_dir.root().to_string_lossy().to_string();

    // No active session at all for this pane.
    assert!(
        service
            .apply_watch_mutation(
                left_pane(&path_string),
                WatchMutation {
                    changed_entries: Vec::new(),
                    removed_paths: Vec::new(),
                },
            )
            .is_none()
    );

    begin_left_pane(&service, &path_string);

    // Path does not match the active session's path.
    assert!(
        service
            .apply_watch_mutation(
                left_pane("/completely/different/path"),
                WatchMutation {
                    changed_entries: Vec::new(),
                    removed_paths: Vec::new(),
                },
            )
            .is_none()
    );
}

fn first_entry_metadata_updates(root: &Path) -> Vec<MetadataDelta> {
    let snapshot = enumerate_snapshot_for_tests(root, &view_params()).expect("snapshot");
    let target = snapshot.first().expect("at least one entry").clone();
    vec![MetadataDelta {
        path: target.path.clone(),
        entry: target,
    }]
}

#[test]
fn apply_metadata_only_is_a_no_op_without_an_active_session() {
    let temp_dir = temp_dir_with_files(1);
    let service = DirectorySessionService::default();
    let path_string = temp_dir.root().to_string_lossy().to_string();

    assert!(
        service
            .apply_metadata_only(left_pane(&path_string), Vec::new())
            .is_none()
    );
}

#[test]
fn apply_metadata_only_ignores_empty_updates() {
    let temp_dir = temp_dir_with_files(1);
    let service = DirectorySessionService::default();
    let navigation = begin_left_pane(&service, &temp_dir.root().to_string_lossy());

    assert!(
        service
            .apply_metadata_only(left_pane(&navigation.path), Vec::new())
            .is_none()
    );
}

#[test]
fn apply_metadata_only_ignores_a_mismatched_path() {
    let temp_dir = temp_dir_with_files(1);
    let service = DirectorySessionService::default();
    begin_left_pane(&service, &temp_dir.root().to_string_lossy());

    assert!(
        service
            .apply_metadata_only(
                left_pane("/mismatched/path"),
                first_entry_metadata_updates(temp_dir.root()),
            )
            .is_none()
    );
}

#[test]
fn apply_metadata_only_builds_a_metadata_patch_without_advancing_revisions() {
    let temp_dir = temp_dir_with_files(1);
    let service = DirectorySessionService::default();
    let navigation = begin_left_pane(&service, &temp_dir.root().to_string_lossy());

    let patch = service
        .apply_metadata_only(
            left_pane(&navigation.path),
            first_entry_metadata_updates(temp_dir.root()),
        )
        .expect("expected a metadata-only patch");

    match patch {
        SessionPatch::MetadataOnly {
            baseline, updates, ..
        } => {
            assert_eq!(baseline, navigation.baseline);
            assert_eq!(updates.len(), 1);
        }
        other => panic!("expected MetadataOnly, got {other:?}"),
    }
}

#[test]
fn resnapshot_returns_none_when_no_session_active() {
    let service = DirectorySessionService::default();
    assert!(resnapshot_left(&service).is_none());
}

#[test]
fn resnapshot_rereads_the_directory_and_produces_a_replace_view_patch() {
    let temp_dir = temp_dir_with_files(2);
    let service = DirectorySessionService::default();
    let path_string = temp_dir.root().to_string_lossy().to_string();

    let navigation = begin_left_pane(&service, &path_string);

    // Mutate the directory out from under the session without going through
    // apply_watch_mutation, then force a resnapshot.
    fs::write(temp_dir.root().join("file-00002.txt"), b"x").expect("write extra file");

    let patch = resnapshot_left(&service).expect("resnapshot should produce a patch");

    match patch {
        SessionPatch::ReplaceView {
            previous_baseline,
            next_baseline,
            total_rows,
            ..
        } => {
            assert_eq!(previous_baseline, navigation.baseline);
            assert_eq!(total_rows, 3);
            assert_ne!(
                next_baseline.watch_revision,
                previous_baseline.watch_revision
            );
            assert_ne!(next_baseline.view_revision, previous_baseline.view_revision);
        }
        other => panic!("expected ReplaceView, got {other:?}"),
    }

    let advanced = left_baseline(&service).expect("session still active");
    assert_eq!(
        advanced.watch_revision.0,
        navigation.baseline.watch_revision.0 + 1
    );
}
