use std::fs;
use std::path::{Path, PathBuf};

use axopane_lib::ops::{ConflictResolution, OpKind, OpRuntime, OpState, process_item_for_tests};

use crate::common::fs_fixtures::{TempTree, write_file};
use crate::common::ops::{WorkerHarness, item_at, op_state};

fn replace_all_state(kind: OpKind, destination_dir: &Path, source: &Path) -> OpState {
    OpState {
        destination_dir: destination_dir.to_path_buf(),
        items: vec![item_at(source, 0)],
        total_items: 1,
        runtime: OpRuntime {
            apply_to_all: Some(ConflictResolution::Replace),
            ..OpRuntime::default()
        },
        ..op_state("merge-op", kind)
    }
}

struct ItemOutcome {
    error_message: Option<String>,
    completed_items: u64,
}

fn run(state: OpState) -> ItemOutcome {
    let harness = WorkerHarness::new(state);
    process_item_for_tests(&harness.context(), &harness.first_item(), None);
    let operation = harness.shared_operation.lock().unwrap();
    ItemOutcome {
        error_message: operation.runtime.error_message.clone(),
        completed_items: operation.runtime.completed_items,
    }
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

/// src/A/{top.txt, x/{shared.txt, new.txt, y/deep.txt}}
/// dst/A/{keep.txt, top.txt, x/{shared.txt, only.txt, y/{deep.txt, keep_deep.txt}}}
struct DeepFixture {
    source: PathBuf,
    destination_dir: PathBuf,
}

fn deep_fixture(root: &Path) -> DeepFixture {
    let source = root.join("src").join("A");
    write_file(&source.join("top.txt"), b"src-top");
    write_file(&source.join("x/shared.txt"), b"src-shared");
    write_file(&source.join("x/new.txt"), b"src-new");
    write_file(&source.join("x/y/deep.txt"), b"src-deep");

    let destination_dir = root.join("dst");
    let target = destination_dir.join("A");
    write_file(&target.join("keep.txt"), b"dst-keep");
    write_file(&target.join("top.txt"), b"dst-top");
    write_file(&target.join("x/shared.txt"), b"dst-shared");
    write_file(&target.join("x/only.txt"), b"dst-only");
    write_file(&target.join("x/y/deep.txt"), b"dst-deep");
    write_file(&target.join("x/y/keep_deep.txt"), b"dst-keep-deep");
    DeepFixture {
        source,
        destination_dir,
    }
}

fn assert_deep_merged(target: &Path) {
    assert_eq!(read(&target.join("keep.txt")), "dst-keep");
    assert_eq!(read(&target.join("top.txt")), "src-top");
    assert_eq!(read(&target.join("x/shared.txt")), "src-shared");
    assert_eq!(read(&target.join("x/new.txt")), "src-new");
    assert_eq!(read(&target.join("x/only.txt")), "dst-only");
    assert_eq!(read(&target.join("x/y/deep.txt")), "src-deep");
    assert_eq!(read(&target.join("x/y/keep_deep.txt")), "dst-keep-deep");
}

#[test]
fn replace_copy_of_folder_merges_nested_contents() {
    let fixture = TempTree::new();
    let DeepFixture {
        source,
        destination_dir,
    } = deep_fixture(fixture.root());

    let ItemOutcome {
        error_message,
        completed_items,
    } = run(replace_all_state(OpKind::Copy, &destination_dir, &source));

    assert_eq!(error_message, None);
    assert_eq!(completed_items, 1);
    assert_deep_merged(&destination_dir.join("A"));
    assert_eq!(read(&source.join("x/y/deep.txt")), "src-deep");
}

#[test]
fn replace_move_of_folder_merges_nested_contents_and_removes_source() {
    let fixture = TempTree::new();
    let DeepFixture {
        source,
        destination_dir,
    } = deep_fixture(fixture.root());

    let ItemOutcome {
        error_message,
        completed_items,
    } = run(replace_all_state(OpKind::Move, &destination_dir, &source));

    assert_eq!(error_message, None);
    assert_eq!(completed_items, 1);
    assert_deep_merged(&destination_dir.join("A"));
    assert!(!source.exists());
}

#[test]
fn replace_merge_lets_source_win_file_and_folder_type_clashes() {
    for kind in [OpKind::Copy, OpKind::Move] {
        let fixture = TempTree::new();
        let source = fixture.root().join("src").join("A");
        write_file(&source.join("was_dir"), b"src-file");
        write_file(&source.join("was_file/inner.txt"), b"src-inner");
        let destination_dir = fixture.root().join("dst");
        let target = destination_dir.join("A");
        write_file(&target.join("was_dir/old.txt"), b"dst-old");
        write_file(&target.join("was_file"), b"dst-file");

        let outcome = run(replace_all_state(kind, &destination_dir, &source));

        assert_eq!(outcome.error_message, None, "{kind:?}");
        assert_eq!(read(&target.join("was_dir")), "src-file");
        assert_eq!(read(&target.join("was_file/inner.txt")), "src-inner");
    }
}

#[test]
fn replace_folder_with_itself_keeps_source_intact() {
    let fixture = TempTree::new();
    let source = fixture.root().join("A");
    write_file(&source.join("x/file.txt"), b"keep");

    let ItemOutcome {
        error_message,
        completed_items,
    } = run(replace_all_state(OpKind::Copy, fixture.root(), &source));

    assert_eq!(error_message, None);
    assert_eq!(completed_items, 1);
    assert_eq!(read(&source.join("x/file.txt")), "keep");
}

#[cfg(unix)]
#[test]
fn replace_merge_replaces_nested_symlink_without_writing_through_it() {
    let fixture = TempTree::new();
    let outside = fixture.root().join("outside.txt");
    write_file(&outside, b"outside");
    let source = fixture.root().join("src").join("A");
    write_file(&source.join("link.txt"), b"src-link");
    let destination_dir = fixture.root().join("dst");
    let target = destination_dir.join("A");
    fs::create_dir_all(&target).unwrap();
    std::os::unix::fs::symlink(&outside, target.join("link.txt")).unwrap();

    let outcome = run(replace_all_state(OpKind::Copy, &destination_dir, &source));

    assert_eq!(outcome.error_message, None);
    assert_eq!(read(&outside), "outside");
    assert!(
        !fs::symlink_metadata(target.join("link.txt"))
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert_eq!(read(&target.join("link.txt")), "src-link");
}
