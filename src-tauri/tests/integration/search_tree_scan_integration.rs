use std::cell::Cell;
use std::path::{Path, PathBuf};

use axopane_lib::search::path_style::PathStyle;
use axopane_lib::search::query::ParsedQuery;
use axopane_lib::search::results::{CANDIDATE_CAP, rank_candidates};
use axopane_lib::search::source::FolderTreeSource;
use axopane_lib::search::tree_scan::{
    SLOTS_PER_READ, TreeSearchRun, candidates, candidates_in_chunks,
};
use axopane_lib::search::{Control, SearchError};
use axopane_lib::size::index::tree::{DirectoryListing, FolderSizeTree};

use crate::common::search::{
    FILES, Source, VISIBLE, WITH_HIDDEN, build, never, never_control, parse_posix, run, sorted,
};

const LIBRARY: &[&str] = &[
    "/Users/alex/Desktop",
    "/Users/alex/Documents/Invoices 2026",
    "/Users/alex/Documents/Work/Invoices",
    "/Users/alex/Invoices",
    "/Users/alex/.config/invoices",
    "/Users/alex/Projects/alex-site/invoices-api",
    "/Users/alexios/Invoices",
    "/Applications",
];

#[test]
fn name_scans_return_matching_folders_as_posix_paths() {
    let source = Source::new(LIBRARY);
    let batch = run(&source, "inv", &VISIBLE);
    assert_eq!(
        sorted(&batch),
        [
            "/Users/alex/Documents/Invoices 2026",
            "/Users/alex/Documents/Work/Invoices",
            "/Users/alex/Invoices",
            "/Users/alex/Projects/alex-site/invoices-api",
            "/Users/alexios/Invoices",
        ]
    );
    assert!(batch.candidates.iter().all(|candidate| candidate.is_dir));
    assert!(
        batch
            .candidates
            .iter()
            .all(|candidate| candidate.modified.is_none())
    );
    assert!(!batch.truncated);
    assert_eq!(
        source.reads(),
        3,
        "one folder chunk, one path read for the kept hits and the file names check"
    );
    assert_eq!(SLOTS_PER_READ, 32_768);
}

#[test]
fn folder_signatures_keep_non_ascii_and_case_folded_names_matchable() {
    let source = Source::new(&[
        "/Users/alex/Cafe\u{301}/Invoices",
        "/Users/alex/\u{212A}elvin",
        "/Users/alex/Résumé",
        "/Users/alex/Resume",
        "/Users/alex/KELP",
    ]);
    assert_eq!(
        sorted(&run(&source, "café", &VISIBLE)),
        ["/Users/alex/Cafe\u{301}"]
    );
    assert_eq!(
        sorted(&run(&source, "kelvin", &VISIBLE)),
        ["/Users/alex/\u{212A}elvin"]
    );
    assert_eq!(
        sorted(&run(&source, "résumé", &VISIBLE)),
        ["/Users/alex/Résumé"]
    );
    assert_eq!(
        sorted(&run(&source, "kelp", &VISIBLE)),
        ["/Users/alex/KELP"]
    );
    assert!(run(&source, "kelpz", &VISIBLE).candidates.is_empty());
    assert_eq!(
        sorted(&run(&source, "café/inv", &VISIBLE)),
        ["/Users/alex/Cafe\u{301}/Invoices"]
    );
}

#[test]
fn hidden_folders_follow_the_option() {
    let source = Source::new(LIBRARY);
    assert!(sorted(&run(&source, "inv", &WITH_HIDDEN)).contains(&"/Users/alex/.config/invoices"));
    assert!(!sorted(&run(&source, "config", &VISIBLE)).contains(&"/Users/alex/.config"));
}

#[test]
fn blocked_protected_roots_hide_their_contents_only() {
    let mut source = Source::new(LIBRARY);
    source.blocked = vec![PathBuf::from("/Users/alex/Documents/")];
    let hits = sorted(&run(&source, "doc", &VISIBLE)).join(",");
    assert_eq!(hits, "/Users/alex/Documents");
    assert!(
        !sorted(&run(&source, "inv", &VISIBLE))
            .iter()
            .any(|path| path.contains("/Documents/"))
    );
}

#[test]
fn file_scope_finds_nothing_without_file_names() {
    let source = Source::new(LIBRARY);
    let batch = run(&source, "inv", &FILES);
    assert!(batch.candidates.is_empty());
    assert!(!batch.truncated);
    assert_eq!(source.reads(), 1, "only the names availability check reads");
    assert!(!source.file_names_available());
}

#[test]
fn browsing_lists_children_of_the_best_matching_folders() {
    let source = Source::new(LIBRARY);
    let batch = run(&source, "alex/", &VISIBLE);
    let hits = rank_candidates(batch.candidates, &parse_posix("alex/"), PathStyle::Posix);
    let paths: Vec<&str> = hits.iter().map(|hit| hit.path.as_str()).collect();
    assert_eq!(
        &paths[..4],
        [
            "/Users/alex/Desktop",
            "/Users/alex/Documents",
            "/Users/alex/Invoices",
            "/Users/alex/Projects",
        ]
    );
    assert!(paths.contains(&"/Users/alexios/Invoices"));
    assert!(!paths.iter().any(|path| path.ends_with(".config")));
}

#[test]
fn anchored_queries_list_or_scan_inside_the_anchor() {
    let source = Source::new(LIBRARY);
    assert_eq!(
        sorted(&run(&source, "~/Documents/", &VISIBLE)),
        [
            "/Users/alex/Documents/Invoices 2026",
            "/Users/alex/Documents/Work"
        ]
    );
    assert!(run(&source, "/Nowhere/", &VISIBLE).candidates.is_empty());
    let scanned = run(&source, "~/Documents/inv", &VISIBLE);
    let hits = rank_candidates(
        scanned.candidates,
        &parse_posix("~/Documents/inv"),
        PathStyle::Posix,
    );
    let paths: Vec<&str> = hits.iter().map(|hit| hit.path.as_str()).collect();
    assert_eq!(
        paths,
        [
            "/Users/alex/Documents/Invoices 2026",
            "/Users/alex/Documents/Work/Invoices"
        ]
    );
}

#[test]
fn scans_read_in_chunks_and_honour_cancellation_and_budget() {
    let source = Source::new(LIBRARY);
    let control = never_control();
    let chunked = candidates_in_chunks(
        &TreeSearchRun {
            source: &source,
            options: &VISIBLE,
            control: &control,
        },
        &parse_posix("inv"),
        4,
    )
    .expect("batch");
    assert_eq!(chunked.candidates.len(), 5);
    assert!(source.reads() > 2);

    let yes = || true;
    let cancelled = Control {
        cancelled: &yes,
        expired: &never,
    };
    assert_eq!(
        candidates(
            &TreeSearchRun {
                source: &source,
                options: &VISIBLE,
                control: &cancelled
            },
            &parse_posix("inv")
        ),
        Err(SearchError::Cancelled)
    );

    let checks = Cell::new(0);
    let after_one = || {
        checks.set(checks.get() + 1);
        checks.get() > 1
    };
    let expiring = Control {
        cancelled: &never,
        expired: &after_one,
    };
    let partial = candidates_in_chunks(
        &TreeSearchRun {
            source: &source,
            options: &VISIBLE,
            control: &expiring,
        },
        &parse_posix("inv"),
        1,
    )
    .expect("partial");
    assert!(partial.truncated);
}

#[test]
fn freed_slots_are_skipped_and_reused_slots_reported() {
    let mut tree = build(LIBRARY);
    assert!(tree.prune(Path::new("/Users/alex/Documents")));
    let source = Source::from_tree(tree);
    assert!(
        !sorted(&run(&source, "inv", &VISIBLE))
            .iter()
            .any(|path| path.contains("Documents"))
    );
    {
        let mut tree = source.tree.lock().unwrap();
        assert!(tree.merge_record(
            Path::new("/Users/alex"),
            DirectoryListing::scanned(0, &["Invoices", "Ledger"])
        ));
    }
    assert!(sorted(&run(&source, "ledger", &VISIBLE)).contains(&"/Users/alex/Ledger"));
}

#[test]
fn read_errors_propagate() {
    let mut source = Source::new(LIBRARY);
    source.fail = Some(SearchError::NotReady);
    let control = never_control();
    assert_eq!(
        candidates(
            &TreeSearchRun {
                source: &source,
                options: &VISIBLE,
                control: &control
            },
            &parse_posix("inv")
        ),
        Err(SearchError::NotReady)
    );
    assert_eq!(
        candidates(
            &TreeSearchRun {
                source: &source,
                options: &VISIBLE,
                control: &control
            },
            &parse_posix("~/")
        ),
        Err(SearchError::NotReady)
    );
}

#[test]
fn a_query_with_nothing_to_match_finds_nothing() {
    let source = Source::new(LIBRARY);
    let empty = ParsedQuery {
        anchor: None,
        folder_segs: Vec::new(),
        name_seg: None,
        browse: true,
    };
    let control = never_control();
    assert!(
        candidates(
            &TreeSearchRun {
                source: &source,
                options: &VISIBLE,
                control: &control
            },
            &empty
        )
        .expect("batch")
        .candidates
        .is_empty()
    );
}

fn bulk(count: usize, exact: usize) -> Source {
    let mut names: Vec<String> = (0..count).map(|index| format!("inv-{index:05}")).collect();
    names.extend((0..exact).map(|index| format!("inv{index}")));
    names.push("inv".to_owned());
    let mut tree = FolderSizeTree::default();
    assert!(tree.add_root(Path::new("/")));
    assert!(tree.merge_record(Path::new("/"), DirectoryListing::scanned(0, &["bulk"])));
    assert!(tree.merge_record(Path::new("/bulk"), DirectoryListing::scanned(0, &names)));
    Source::from_tree(tree)
}

#[test]
fn broad_scans_keep_the_best_tiers_up_to_the_cap() {
    let control = never_control();
    for count in [2 * CANDIDATE_CAP + 500, CANDIDATE_CAP + 500] {
        let source = bulk(count, 0);
        let batch = candidates_in_chunks(
            &TreeSearchRun {
                source: &source,
                options: &VISIBLE,
                control: &control,
            },
            &parse_posix("inv"),
            1_000,
        )
        .expect("batch");
        assert!(batch.truncated, "{count}");
        assert_eq!(batch.candidates.len(), CANDIDATE_CAP);
        assert!(
            batch
                .candidates
                .iter()
                .any(|candidate| candidate.path == "/bulk/inv"),
            "{count}"
        );
    }
}

#[test]
fn listing_a_huge_folder_stops_at_the_cap() {
    let source = bulk(CANDIDATE_CAP + 10, 0);
    let batch = run(&source, "/bulk/", &VISIBLE);
    assert!(batch.truncated);
    assert_eq!(batch.candidates.len(), CANDIDATE_CAP);
}

#[test]
fn a_compaction_during_a_query_restarts_it_once_with_the_same_hits() {
    let steady = Source::new(LIBRARY);
    let expected = sorted(&run(&steady, "inv", &VISIBLE)).join(",");
    let reads_per_query = steady.reads();
    let mut compacted = Source::new(LIBRARY);
    compacted.compactions_after_reads = vec![1];

    let batch = run(&compacted, "inv", &VISIBLE);

    assert_eq!(sorted(&batch).join(","), expected);
    assert!(!batch.truncated);
    assert_eq!(compacted.reads(), 2 * reads_per_query, "one restart");
}

#[test]
fn a_second_compaction_during_the_restart_marks_the_hits_truncated() {
    let steady = Source::new(LIBRARY);
    run(&steady, "inv", &VISIBLE);
    let reads_per_query = steady.reads();
    let mut compacted = Source::new(LIBRARY);
    compacted.compactions_after_reads = vec![1, reads_per_query + 1];

    let batch = run(&compacted, "inv", &VISIBLE);

    assert!(batch.truncated);
    assert_eq!(compacted.reads(), 2 * reads_per_query, "never a third try");
}
