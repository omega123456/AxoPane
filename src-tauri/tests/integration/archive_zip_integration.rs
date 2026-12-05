use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::time::Duration;

use axopane_lib::ops::{OpKind, OpStatus, OpsService, StartOpRequest};
use zip::ZipArchive;

use crate::common::fs_fixtures::{TempTree, path_text};
use crate::common::ops::{item_at, volume};
use crate::common::wait::{WAIT_TIMEOUT, wait_until};

#[test]
fn archive_work_is_queued_and_reports_completion_through_ops() {
    let fixture = TempTree::new();
    let source = fixture.write("source.txt", b"queued archive");
    let archive_dir = fixture.dir("archives");

    let service = OpsService::new(Duration::from_secs(5));
    service.set_volumes(vec![volume(&fixture.root_text())]);
    let id = service.start_op(StartOpRequest {
        kind: OpKind::Compress,
        destination_dir: path_text(&archive_dir.join("source.zip")),
        items: vec![item_at(&source, 0)],
    });
    assert!(
        service
            .snapshot()
            .iter()
            .any(|entry| entry.progress.operation_id == id)
    );

    wait_for_completion(&service, &id);
    assert!(archive_dir.join("source.zip").exists());
}

fn nested_payload(root: &std::path::Path) -> std::path::PathBuf {
    let source = root.join("payload");
    fs::create_dir_all(source.join("level1/level2")).expect("nested dirs");
    fs::write(source.join("root.txt"), b"root content").expect("root file");
    fs::write(source.join("level1/mid.txt"), b"mid content").expect("mid file");
    fs::write(
        source.join("level1/level2/deep.txt"),
        b"deep nested content",
    )
    .expect("deep file");

    #[cfg(unix)]
    std::os::unix::fs::symlink("mid.txt", source.join("level1/link-to-mid.txt"))
        .expect("symlink member");
    source
}

fn is_completed(service: &OpsService, id: &str) -> bool {
    service.snapshot().iter().any(|entry| {
        entry.progress.operation_id == id && entry.progress.status == OpStatus::Completed
    })
}

fn wait_for_completion(service: &OpsService, id: &str) {
    wait_until(WAIT_TIMEOUT, "the archive operation to complete", || {
        is_completed(service, id)
    });
}

fn archive_members(archive_path: &std::path::Path) -> BTreeMap<String, Vec<u8>> {
    let file = fs::File::open(archive_path).expect("open archive");
    let mut archive = ZipArchive::new(file).expect("read archive");
    let mut members: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).expect("archive entry");
        let name = entry.name().to_string();
        let mut contents = Vec::new();
        if !entry.is_dir() {
            entry.read_to_end(&mut contents).expect("read entry");
        }
        members.insert(name, contents);
    }
    members
}

fn member<'a>(members: &'a BTreeMap<String, Vec<u8>>, name: &str) -> Option<&'a [u8]> {
    members.get(name).map(Vec::as_slice)
}

#[test]
fn compresses_a_multi_level_nested_tree_through_the_queue() {
    let fixture = TempTree::new();
    let source = nested_payload(fixture.root());
    let archive_dir = fixture.root().join("archives");
    fs::create_dir(&archive_dir).expect("archive dir");

    let service = OpsService::new(Duration::from_secs(5));
    service.set_volumes(vec![volume(&fixture.root_text())]);
    let archive_path = archive_dir.join("payload.zip");
    let id = service.start_op(StartOpRequest {
        kind: OpKind::Compress,
        destination_dir: path_text(&archive_path),
        items: vec![item_at(&source, 0)],
    });
    wait_for_completion(&service, &id);
    assert!(is_completed(&service, &id));
    assert!(archive_path.exists());

    let members = archive_members(&archive_path);
    assert_eq!(
        member(&members, "payload/root.txt"),
        Some(b"root content".as_slice())
    );
    assert_eq!(
        member(&members, "payload/level1/mid.txt"),
        Some(b"mid content".as_slice())
    );
    assert_eq!(
        member(&members, "payload/level1/level2/deep.txt"),
        Some(b"deep nested content".as_slice())
    );

    #[cfg(unix)]
    assert_eq!(
        member(&members, "payload/level1/link-to-mid.txt"),
        Some(b"mid.txt".as_slice()),
        "symlink member stores its link target as content"
    );
}
