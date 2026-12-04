use std::path::{Path, PathBuf};

use axopane_lib::trash::replace_fake_trash_dir_for_tests;
use tempfile::{TempDir, tempdir};

pub struct FakeTrashOverride {
    previous: Option<PathBuf>,
}

impl FakeTrashOverride {
    pub fn install(trash_dir: &Path) -> Self {
        let previous = replace_fake_trash_dir_for_tests(Some(trash_dir.to_path_buf()));
        Self { previous }
    }
}

impl Drop for FakeTrashOverride {
    fn drop(&mut self) {
        replace_fake_trash_dir_for_tests(self.previous.take());
    }
}

pub struct IsolatedFakeTrash {
    _override: FakeTrashOverride,
    _trash_dir: TempDir,
}

pub fn isolated_fake_trash() -> IsolatedFakeTrash {
    let trash_dir = tempdir().expect("isolated fake trash dir");
    IsolatedFakeTrash {
        _override: FakeTrashOverride::install(trash_dir.path()),
        _trash_dir: trash_dir,
    }
}
