use std::collections::BTreeMap;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axopane_lib::search::path_style::PathStyle;
use axopane_lib::search::query::{ParsedQuery, parse};
use axopane_lib::search::results::rank_candidates;
use axopane_lib::search::service::SearchBackend;
use axopane_lib::search::source::FolderTreeSource;
use axopane_lib::search::tree_scan::{TreeSearchRun, candidates};
use axopane_lib::search::{
    Candidate, CandidateBatch, Control, SearchError, SearchOptions, SearchScope,
};
use axopane_lib::size::everything::{
    EverythingHandle, EverythingQuery, EverythingQueryResult, EverythingRow,
};
use axopane_lib::size::index::IndexRead;
use axopane_lib::size::index::names::FileNameStore;
use axopane_lib::size::index::names::file::NAMES_FILE;
use axopane_lib::size::index::segment::{MappedSegment, SegmentTarget};
use axopane_lib::size::index::tree::{DirectoryListing, FolderSizeTree, Graft};
use tempfile::{TempDir, tempdir};

use crate::common::segment::{
    Compaction, SegmentPlace, Walked, compacted, graft_walk_segment, index_over, packed, paths_in,
};

pub const POSIX_HOME: &str = "/Users/alex";
pub const WINDOWS_HOME: &str = r"C:\Users\alex";

pub const WIN: PathStyle = PathStyle::Windows;
pub const POSIX: PathStyle = PathStyle::Posix;

pub const VISIBLE: SearchOptions = SearchOptions {
    include_hidden: false,
    scope: SearchScope::All,
};

pub const WITH_HIDDEN: SearchOptions = SearchOptions {
    include_hidden: true,
    scope: SearchScope::All,
};

pub const FILES: SearchOptions = SearchOptions {
    include_hidden: false,
    scope: SearchScope::Files,
};

pub const WITH_HIDDEN_FILES: SearchOptions = SearchOptions {
    include_hidden: true,
    scope: SearchScope::Files,
};

pub const FOLDERS: SearchOptions = SearchOptions {
    include_hidden: false,
    scope: SearchScope::Folders,
};

pub fn folder_candidate(path: impl Into<String>) -> Candidate {
    Candidate {
        path: path.into(),
        is_dir: true,
        modified: None,
    }
}

pub fn file_candidate(path: impl Into<String>) -> Candidate {
    Candidate {
        path: path.into(),
        is_dir: false,
        modified: None,
    }
}

pub fn parse_posix(raw: &str) -> ParsedQuery {
    parse(raw, PathStyle::Posix, Some(POSIX_HOME)).expect("query")
}

pub fn parse_windows(raw: &str) -> ParsedQuery {
    parse(raw, PathStyle::Windows, Some(WINDOWS_HOME)).expect("query")
}

pub fn never() -> bool {
    false
}

pub fn never_control() -> Control<'static> {
    Control {
        cancelled: &never,
        expired: &never,
    }
}

pub fn everything_row(parent: &str, name: &str) -> EverythingRow {
    EverythingRow {
        path: parent.to_owned(),
        file_name: name.to_owned(),
        is_folder: false,
        size: None,
        modified_filetime: None,
    }
}

pub fn everything_backend(rows: Vec<EverythingRow>) -> SearchBackend {
    let responder = move |_: &EverythingQuery| {
        Some(EverythingQueryResult {
            rows: rows.clone(),
            total: u32::try_from(rows.len()).expect("row count fits u32"),
        })
    };
    let handle = EverythingHandle::test_with_responder(Arc::new(responder));
    SearchBackend::Everything(Arc::new(handle))
}

const NO_NAMES_FILE: &str = "no-file-names.bin";

pub struct Source {
    pub tree: Mutex<FolderSizeTree>,
    pub names: Mutex<FileNameStore>,
    pub blocked: Vec<PathBuf>,
    reads: AtomicUsize,
    pub fail: Option<SearchError>,
    pub compactions_after_reads: Vec<usize>,
}

impl Source {
    pub fn new(folders: &[&str]) -> Self {
        Self::from_tree(build(folders))
    }

    pub fn from_tree(tree: FolderSizeTree) -> Self {
        Self::with_names(tree, FileNameStore::new(PathBuf::from(NO_NAMES_FILE)))
    }

    pub fn with_names(tree: FolderSizeTree, names: FileNameStore) -> Self {
        Self {
            tree: Mutex::new(tree),
            names: Mutex::new(names),
            blocked: Vec::new(),
            reads: AtomicUsize::new(0),
            fail: None,
            compactions_after_reads: Vec::new(),
        }
    }

    pub fn reads(&self) -> usize {
        self.reads.load(Ordering::SeqCst)
    }
}

impl FolderTreeSource for Source {
    fn read(&self, read: &mut dyn FnMut(IndexRead<'_>)) -> Result<(), SearchError> {
        if let Some(error) = &self.fail {
            return Err(error.clone());
        }
        let read_number = self.reads.fetch_add(1, Ordering::SeqCst) + 1;
        let compactions_so_far = self
            .compactions_after_reads
            .iter()
            .filter(|&&after| after < read_number)
            .count();
        let tree = self.tree.lock().unwrap();
        let names = self.names.lock().unwrap();
        read(IndexRead {
            tree: &tree,
            names: &names,
            blocked: &self.blocked,
            generation: u64::try_from(compactions_so_far).expect("generation fits u64"),
        });
        Ok(())
    }
}

pub fn build(folders: &[&str]) -> FolderSizeTree {
    let mut children: BTreeMap<String, Vec<String>> = BTreeMap::new();
    children.entry("/".to_owned()).or_default();
    for folder in folders {
        let mut parent = "/".to_owned();
        for name in folder.trim_start_matches('/').split('/') {
            children
                .entry(parent.clone())
                .or_default()
                .push(name.to_owned());
            parent = PathStyle::Posix.join(&parent, name);
            children.entry(parent.clone()).or_default();
        }
    }
    let mut tree = FolderSizeTree::default();
    assert!(tree.add_root(Path::new("/")));
    for (parent, names) in &children {
        assert!(
            tree.merge_record(Path::new(parent), DirectoryListing::scanned(0, names)),
            "{parent}"
        );
    }
    tree
}

pub fn run(source: &Source, raw: &str, options: &SearchOptions) -> CandidateBatch {
    let control = never_control();
    candidates(
        &TreeSearchRun {
            source,
            options,
            control: &control,
        },
        &parse_posix(raw),
    )
    .expect("batch")
}

pub fn sorted(batch: &CandidateBatch) -> Vec<&str> {
    let mut paths: Vec<&str> = batch
        .candidates
        .iter()
        .map(|candidate| candidate.path.as_str())
        .collect();
    paths.sort_unstable();
    paths
}

pub const SMALL_BLOCK_TARGET: usize = 64;
pub const LARGE_BLOCK_TARGET: usize = 256 * 1024;
const SEGMENT_TOKEN: u64 = 7;
const GRAFT_TOKEN: u64 = 8;
const PATH_SEPARATOR: char = '/';
const GRAFT_DIRECTORY_PREFIX: &str = "graft";

pub struct Folder {
    pub path: String,
    pub files: Vec<String>,
}

pub fn folder(path: &str, files: &[&str]) -> Folder {
    Folder {
        path: path.to_owned(),
        files: files.iter().map(|file| (*file).to_owned()).collect(),
    }
}

pub fn library() -> Vec<Folder> {
    vec![
        folder(
            "/Users/alex/project",
            &["README.md", "notes.txt", ".hidden.md"],
        ),
        folder("/Users/alex/project/docs", &["guide.md", "diagram.png"]),
        folder("/Users/alex/project/docs/deep/deeper", &["buried.md"]),
        folder("/Users/alex/project/.agent/plans", &["plan.md"]),
        folder("/Users/alex/other", &["readme.md", "stray.md"]),
        folder("/Users/alex/Documents", &["invoice-2026.pdf", "letter.md"]),
        folder("/Users/alex/Documents/Work", &["invoice-old.pdf"]),
        folder("/Users/alex/Invoices", &[]),
        folder("/Applications", &["Calendar.app"]),
    ]
}

pub struct Fixture {
    pub temp_dir: TempDir,
    pub source: Source,
}

impl Fixture {
    pub fn new(folders: &[Folder]) -> Self {
        Self::with_block_target(folders, LARGE_BLOCK_TARGET)
    }

    pub fn with_block_target(folders: &[Folder], block_target: usize) -> Self {
        Self::over_tree(tree_of(folders), folders, block_target)
    }

    pub fn over_tree(tree: FolderSizeTree, folders: &[Folder], block_target: usize) -> Self {
        let temp_dir = tempdir().expect("temp dir");
        let mut names = FileNameStore::new(temp_dir.path().join(NAMES_FILE));
        for folder in folders {
            names.set_names(slot(&tree, &folder.path), packed(&folder.files));
        }
        let unsaved = UnsavedIndex { tree, names };
        Self {
            source: saved_in_a_segment(temp_dir.path(), unsaved, block_target),
            temp_dir,
        }
    }

    pub fn slot(&self, path: &str) -> u32 {
        slot(&self.source.tree.lock().unwrap(), path)
    }

    pub fn blocks_read(&self) -> u64 {
        self.source.names.lock().unwrap().counters().blocks_read
    }

    pub fn block_count(&self) -> u64 {
        u64::try_from(self.source.names.lock().unwrap().block_count())
            .expect("block count fits u64")
    }

    pub fn graft(&self, top: &str, folders: &[Folder]) -> Range<u32> {
        let directory = self.graft_directory(top);
        let place = SegmentPlace {
            directory: &directory,
            root: Path::new(top),
            token: GRAFT_TOKEN,
        };
        let segment = Arc::new(graft_walk_segment(place, &walk_records(folders)));
        let file_names = segment.shared_file_names();
        let mut tree = self.source.tree.lock().unwrap();
        let mut names = self.source.names.lock().unwrap();
        let ids = tree
            .install_graft(Graft {
                path: Path::new(top),
                segment,
                kept: &[],
            })
            .expect("graft installed");
        names.attach_segment(ids.clone(), file_names);
        for removed in tree.take_removed_slots() {
            names.tombstone(removed);
        }
        for removed in tree.take_removed_ranges() {
            names.tombstone_range(removed);
        }
        ids
    }

    fn graft_directory(&self, top: &str) -> PathBuf {
        let flattened = top.replace(PATH_SEPARATOR, "-");
        let directory = self
            .temp_dir
            .path()
            .join(format!("{GRAFT_DIRECTORY_PREFIX}{flattened}"));
        std::fs::create_dir_all(&directory).expect("graft directory");
        directory
    }

    pub fn ranked(&self, raw: &str, options: &SearchOptions) -> Vec<String> {
        ranked(&self.source, raw, options)
    }
}

fn walk_records(folders: &[Folder]) -> Vec<Walked> {
    folders
        .iter()
        .map(|walked| Walked {
            path: PathBuf::from(&walked.path),
            direct: 0,
            denied: false,
            subdirs: child_names(folders, &walked.path),
            files: walked.files.clone(),
        })
        .collect()
}

pub fn child_names(folders: &[Folder], parent: &str) -> Vec<String> {
    let children = folders
        .iter()
        .map(|folder| Path::new(&folder.path))
        .filter(|path| path.parent() == Some(Path::new(parent)));
    children
        .filter_map(|path| path.file_name())
        .map(|name| name.to_string_lossy().into_owned())
        .collect()
}

pub fn tree_of(folders: &[Folder]) -> FolderSizeTree {
    let paths: Vec<&str> = folders.iter().map(|folder| folder.path.as_str()).collect();
    build(&paths)
}

pub fn slot(tree: &FolderSizeTree, path: &str) -> u32 {
    tree.lookup(Path::new(path)).expect("folder in tree")
}

pub struct UnsavedIndex {
    pub tree: FolderSizeTree,
    pub names: FileNameStore,
}

pub fn source_over(segment: MappedSegment, directory: &Path) -> Source {
    let index = index_over(segment, &directory.join(NAMES_FILE));
    Source::with_names(index.tree, index.names)
}

pub fn saved_in_a_segment(directory: &Path, unsaved: UnsavedIndex, block_target: usize) -> Source {
    let segment = compacted(Compaction {
        tree: &unsaved.tree,
        names: &unsaved.names,
        target: SegmentTarget {
            paths: paths_in(directory),
            token: SEGMENT_TOKEN,
        },
        block_target,
    });
    source_over(segment, directory)
}

pub fn ranked(source: &Source, raw: &str, options: &SearchOptions) -> Vec<String> {
    let batch = run(source, raw, options);
    rank_candidates(batch.candidates, &parse_posix(raw), PathStyle::Posix)
        .into_iter()
        .map(|hit| hit.path)
        .collect()
}
