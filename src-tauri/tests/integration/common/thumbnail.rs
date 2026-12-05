use std::path::Path;

use axopane_lib::thumbnails::scheduler::ThumbnailSubscriber;
use axopane_lib::thumbnails::types::{ThumbnailCandidate, ThumbnailFingerprint};

use crate::common::LEFT_PANE;

pub const THUMBNAIL_FOLDER: &str = "/folder";
const FAKE_MODIFIED_UNIX_SECONDS: u64 = 1;
const FAKE_SIZE_BYTES: u64 = 4;

pub fn subscriber(tab: &str, generation: u64) -> ThumbnailSubscriber {
    ThumbnailSubscriber {
        pane_id: LEFT_PANE.into(),
        tab_id: tab.into(),
        path: THUMBNAIL_FOLDER.into(),
        generation,
    }
}

pub fn fake_candidate(name: &str, is_directory: bool) -> ThumbnailCandidate {
    let fingerprint = ThumbnailFingerprint::from_metadata(
        Path::new(name),
        FAKE_MODIFIED_UNIX_SECONDS,
        FAKE_SIZE_BYTES,
    );
    ThumbnailCandidate::new(fingerprint, is_directory)
}
