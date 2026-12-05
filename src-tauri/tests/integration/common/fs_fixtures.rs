use std::fs;
use std::path::{Path, PathBuf};

use axopane_lib::fs::DirectoryEntry;
use tempfile::{TempDir, tempdir};

const SEEDED_FILE_BYTE: u8 = b'x';
const FIXTURE_ENTRY_BYTES: u64 = 1;
const FIXTURE_ENTRY_TYPE: &str = "TXT file";

pub struct TempTree {
    temp_dir: TempDir,
    root: PathBuf,
}

impl Default for TempTree {
    fn default() -> Self {
        Self::new()
    }
}

impl TempTree {
    pub fn new() -> Self {
        let temp_dir = tempdir().expect("temp dir");
        let root = temp_dir.path().to_path_buf();
        Self { temp_dir, root }
    }

    pub fn with_root(relative: &str) -> Self {
        let temp_dir = tempdir().expect("temp dir");
        let root = temp_dir.path().join(relative);
        Self { temp_dir, root }
    }

    pub fn directory(&self) -> &Path {
        self.temp_dir.path()
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn root_text(&self) -> String {
        path_text(&self.root)
    }

    pub fn join(&self, relative: &str) -> PathBuf {
        self.root.join(relative)
    }

    pub fn write(&self, relative: &str, contents: impl AsRef<[u8]>) -> PathBuf {
        let path = self.join(relative);
        write_file(&path, contents.as_ref());
        path
    }

    pub fn dir(&self, relative: &str) -> PathBuf {
        let path = self.join(relative);
        fs::create_dir_all(&path).expect("create fixture dir");
        path
    }
}

pub fn temp_dir_with_files(count: usize) -> TempTree {
    let tree = TempTree::new();
    seed_files(tree.root(), count);
    tree
}

pub fn seed_files(root: &Path, count: usize) -> Vec<PathBuf> {
    (0..count)
        .map(|number| {
            let path = root.join(format!("file-{number:05}.txt"));
            write_file(&path, &[SEEDED_FILE_BYTE]);
            path
        })
        .collect()
}

pub fn child_dirs(root: &Path, names: &[&str]) -> Vec<PathBuf> {
    names
        .iter()
        .map(|name| {
            let path = root.join(name);
            fs::create_dir_all(&path).expect("create child dir");
            path
        })
        .collect()
}

pub fn write_file(path: &Path, contents: &[u8]) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent dir");
    }
    fs::write(path, contents).expect("write fixture file");
}

pub fn path_text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub fn directory_entry_fixture(path: &str, name: &str) -> DirectoryEntry {
    DirectoryEntry {
        id: path.to_string(),
        name: name.to_string(),
        path: path.to_string(),
        is_dir: false,
        icon_data_url: None,
        size_bytes: Some(FIXTURE_ENTRY_BYTES),
        item_count: None,
        type_label: FIXTURE_ENTRY_TYPE.to_string(),
        modified_at: None,
        created_at: None,
        attributes: Vec::new(),
        is_hidden: false,
        is_system: false,
    }
}
