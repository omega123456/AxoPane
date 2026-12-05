use std::fs;
use std::path::{Path, PathBuf};

use axopane_lib::size::index::names::block::{BlockBuilder, BuiltBlock, checksum};
use axopane_lib::size::index::names::file::{
    MappedNames, NAMES_FILE, NAMES_FORMAT_VERSION, NamesFileWriter, NamesHeader, SPILL_SUFFIX,
    remove_if_present, spill_path,
};
use axopane_lib::size::index::persist::temp_path;

use crate::common::fs_fixtures::TempTree;
use crate::common::segment::{SEGMENT_HEADER_BYTES, corrupt_byte_at, packed};

const DIRECTORY_ENTRY_BYTES: usize = 32;
const CACHE_DIRECTORY: &str = "cache";

/// One block per folder range: 0..2, 2..5, 5..6.
fn blocks() -> Vec<BuiltBlock> {
    let mut first = BlockBuilder::new(0);
    first.push(0, packed(&["root.txt"]).as_bytes());
    first.push(1, packed(&["a.md", ".env"]).as_bytes());
    let mut second = BlockBuilder::new(2);
    second.push(2, &[]);
    second.push(4, packed(&["deep.rs"]).as_bytes());
    let mut third = BlockBuilder::new(5);
    third.push(5, packed(&["last"]).as_bytes());
    vec![first.finish(), second.finish(), third.finish()]
}

const HEADER: NamesHeader = NamesHeader {
    event_id: 4242,
    pair_token: 77,
    folder_count: 6,
};

fn fixture() -> TempTree {
    TempTree::with_root(CACHE_DIRECTORY)
}

fn names_path(fixture: &TempTree) -> PathBuf {
    fixture.join(NAMES_FILE)
}

fn write_file(path: &Path, blocks: &[BuiltBlock], header: NamesHeader) {
    let mut writer = NamesFileWriter::create(path).expect("writer");
    for block in blocks {
        writer
            .append(block.stored(), block.span.first_ordinal)
            .expect("append");
    }
    let temp = writer.finish(header).expect("finish");
    assert_eq!(temp, temp_path(path));
    fs::rename(temp, path).expect("rename into place");
}

fn names_at(file: &MappedNames, ordinal: u32) -> Option<Vec<u8>> {
    let index = file.blocks_covering(ordinal..ordinal + 1).start;
    let touched = file.touch_block(index).expect("verifies");
    touched.view.names_of(ordinal).map(<[u8]>::to_vec)
}

#[test]
fn a_written_file_maps_and_locates_blocks_by_folder_range() {
    let fixture = fixture();
    write_file(&names_path(&fixture), &blocks(), HEADER);
    let bytes = fs::read(names_path(&fixture)).expect("written");
    let version = u32::from_le_bytes(bytes[8..12].try_into().expect("version field"));
    assert_eq!(version, 3, "format 3 on disk");
    let file = MappedNames::open(&names_path(&fixture)).expect("opens");
    assert_eq!(file.header(), HEADER);
    assert_eq!(file.block_count(), 3);
    assert_eq!(file.span(1).map(|span| span.ordinals()), Some(2..5));
    assert_eq!(file.span(3), None);
    assert!(file.block(3).is_none());
    assert_eq!(file.blocks_covering(0..1), 0..1);
    assert_eq!(file.blocks_covering(1..3), 0..2);
    assert_eq!(file.blocks_covering(3..4), 1..2);
    assert_eq!(file.blocks_covering(0..6), 0..3);
    assert_eq!(
        file.blocks_covering(4..4),
        1..1,
        "an empty range selects nothing"
    );
    assert_eq!(file.blocks_covering(9..12), 3..3);
    assert_eq!(file.block_starting_at(2), Some(1));
    assert_eq!(file.block_starting_at(3), None);
    assert_eq!(
        names_at(&file, 1),
        Some(packed(&["a.md", ".env"]).as_bytes().to_vec())
    );
    assert_eq!(
        names_at(&file, 4),
        Some(packed(&["deep.rs"]).as_bytes().to_vec())
    );
    assert_eq!(names_at(&file, 3), None);
    assert!(!temp_path(&names_path(&fixture)).exists());
}

#[test]
fn an_empty_file_is_valid_and_missing_or_foreign_files_are_not() {
    let fixture = fixture();
    let empty = NamesHeader {
        folder_count: 0,
        ..HEADER
    };
    write_file(&names_path(&fixture), &[], empty);
    let file = MappedNames::open(&names_path(&fixture)).expect("opens");
    assert_eq!(file.block_count(), 0);
    assert_eq!(file.blocks_covering(0..10), 0..0);
    drop(file);

    assert!(MappedNames::open(&names_path(&fixture).with_file_name("missing.bin")).is_none());
    assert!(MappedNames::open(fixture.root()).is_none());
    fs::write(names_path(&fixture), b"").expect("empty file");
    assert!(MappedNames::open(&names_path(&fixture)).is_none());
    fs::write(names_path(&fixture), b"not a names file at all, just text").expect("text");
    assert!(MappedNames::open(&names_path(&fixture)).is_none());
}

#[test]
fn any_header_or_directory_corruption_rejects_the_file() {
    let fixture = fixture();
    write_file(&names_path(&fixture), &blocks(), HEADER);
    let bytes = fs::read(names_path(&fixture)).expect("written");
    let blocks_len: usize = blocks().iter().map(|block| block.bytes.len()).sum();
    let directory_start = SEGMENT_HEADER_BYTES + blocks_len;
    let covered = (0..SEGMENT_HEADER_BYTES).chain(directory_start..bytes.len());
    for at in covered {
        let mut corrupt = bytes.clone();
        corrupt[at] ^= 0x41;
        fs::write(names_path(&fixture), &corrupt).expect("corrupt");
        assert!(
            MappedNames::open(&names_path(&fixture)).is_none(),
            "flip at {at}"
        );
    }
    for len in [
        0,
        SEGMENT_HEADER_BYTES - 1,
        SEGMENT_HEADER_BYTES,
        bytes.len() - 1,
    ] {
        fs::write(names_path(&fixture), &bytes[..len]).expect("truncated");
        assert!(
            MappedNames::open(&names_path(&fixture)).is_none(),
            "truncated to {len}"
        );
    }
    let mut longer = bytes.clone();
    longer.push(0);
    fs::write(names_path(&fixture), &longer).expect("longer");
    assert!(MappedNames::open(&names_path(&fixture)).is_none());
}

#[test]
fn a_corrupt_block_still_maps_but_fails_its_own_checksum() {
    let fixture = fixture();
    write_file(&names_path(&fixture), &blocks(), HEADER);
    corrupt_byte_at(&names_path(&fixture), SEGMENT_HEADER_BYTES);
    let mapped = MappedNames::open(&names_path(&fixture)).expect("header still valid");
    assert!(mapped.touch_block(0).is_err());
    assert!(
        mapped.touch_block(0).is_err(),
        "a failed block is never trusted"
    );
    assert!(mapped.touch_block(3).is_err(), "no such block");
    let first_touch = mapped.touch_block(1).expect("verifies");
    assert!(first_touch.newly_verified);
    let second_touch = mapped.touch_block(1).expect("trusted");
    assert!(!second_touch.newly_verified, "verified once per mapping");
    assert_eq!(
        second_touch.view.names_of(4),
        Some(packed(&["deep.rs"]).as_bytes())
    );
}

#[test]
fn a_fresh_mapping_verifies_its_blocks_again() {
    let fixture = fixture();
    write_file(&names_path(&fixture), &blocks(), HEADER);
    let first = MappedNames::open(&names_path(&fixture)).expect("opens");
    assert!(first.touch_block(2).expect("verifies").newly_verified);
    let second = MappedNames::open(&names_path(&fixture)).expect("opens");
    assert!(second.touch_block(2).expect("verifies").newly_verified);
    assert!(!first.touch_block(2).expect("trusted").newly_verified);
}

struct CraftedEntry {
    offset: u64,
    byte_len: u32,
    first: u32,
    count: u32,
    name_count: u32,
}

struct Crafted {
    magic: &'static [u8; 8],
    version: u32,
    folder_count: u32,
    directory_offset: Option<u64>,
    entries: Vec<CraftedEntry>,
}

fn one_block() -> BuiltBlock {
    let mut builder = BlockBuilder::new(0);
    builder.push(0, packed(&["x"]).as_bytes());
    builder.push(1, &[]);
    builder.finish()
}

fn valid_crafted() -> Crafted {
    let block = one_block();
    Crafted {
        magic: b"AXONAME\0",
        version: NAMES_FORMAT_VERSION,
        folder_count: 2,
        directory_offset: None,
        entries: vec![CraftedEntry {
            offset: u64::try_from(SEGMENT_HEADER_BYTES).expect("header bytes fit u64"),
            byte_len: u32::try_from(block.bytes.len()).expect("block len fits u32"),
            first: 0,
            count: 2,
            name_count: block.name_count,
        }],
    }
}

/// Lays out a names file by hand with a correct header checksum.
fn crafted_bytes(crafted: &Crafted) -> Vec<u8> {
    let block = one_block();
    let natural_offset =
        u64::try_from(SEGMENT_HEADER_BYTES + block.bytes.len()).expect("natural offset fits u64");
    let mut header = crafted.magic.to_vec();
    header.extend_from_slice(&crafted.version.to_le_bytes());
    header.extend_from_slice(&crafted.folder_count.to_le_bytes());
    header.extend_from_slice(&1_u64.to_le_bytes());
    header.extend_from_slice(&2_u64.to_le_bytes());
    let entry_count = u32::try_from(crafted.entries.len()).expect("entry count fits u32");
    header.extend_from_slice(&entry_count.to_le_bytes());
    header.extend_from_slice(&0_u32.to_le_bytes());
    header.extend_from_slice(
        &crafted
            .directory_offset
            .unwrap_or(natural_offset)
            .to_le_bytes(),
    );
    let mut directory = Vec::new();
    for entry in &crafted.entries {
        directory.extend_from_slice(&entry.offset.to_le_bytes());
        directory.extend_from_slice(&entry.byte_len.to_le_bytes());
        directory.extend_from_slice(&entry.first.to_le_bytes());
        directory.extend_from_slice(&entry.count.to_le_bytes());
        directory.extend_from_slice(&entry.name_count.to_le_bytes());
        directory.extend_from_slice(&block.checksum.to_le_bytes());
    }
    let mut covered = header.clone();
    covered.extend_from_slice(&directory);
    let mut encoded = header;
    encoded.extend_from_slice(&block.bytes);
    encoded.extend_from_slice(&directory);
    encoded.extend_from_slice(&checksum(&covered).to_le_bytes());
    encoded
}

fn crafted_opens(crafted: &Crafted) -> bool {
    let fixture = fixture();
    fs::create_dir_all(fixture.root()).expect("cache dir");
    fs::write(names_path(&fixture), crafted_bytes(crafted)).expect("crafted");
    MappedNames::open(&names_path(&fixture)).is_some()
}

fn with_entry(edit: impl FnOnce(&mut CraftedEntry)) -> Crafted {
    let mut crafted = valid_crafted();
    edit(&mut crafted.entries[0]);
    crafted
}

#[test]
fn header_violations_are_rejected_even_with_a_valid_checksum() {
    assert!(crafted_opens(&valid_crafted()), "control");
    assert_eq!(DIRECTORY_ENTRY_BYTES, 32);
    assert_eq!(NAMES_FORMAT_VERSION, 3, "raw signature blocks");
    let rejected = [
        (
            Crafted {
                magic: b"AXOSIZE\0",
                ..valid_crafted()
            },
            "foreign magic",
        ),
        (
            Crafted {
                version: NAMES_FORMAT_VERSION + 1,
                ..valid_crafted()
            },
            "newer version",
        ),
        (
            Crafted {
                version: NAMES_FORMAT_VERSION - 1,
                ..valid_crafted()
            },
            "older zstd version",
        ),
        (
            Crafted {
                folder_count: 3,
                ..valid_crafted()
            },
            "blocks do not cover every folder",
        ),
        (
            Crafted {
                directory_offset: Some(8),
                ..valid_crafted()
            },
            "directory overlaps the header",
        ),
        (
            Crafted {
                directory_offset: Some(u64::MAX),
                ..valid_crafted()
            },
            "directory beyond the file",
        ),
    ];
    for (crafted, what) in rejected {
        assert!(!crafted_opens(&crafted), "{what}");
    }
}

#[test]
fn directory_entry_violations_are_rejected_even_with_a_valid_checksum() {
    let rejected = [
        (with_entry(|entry| entry.first = 1), "first block not at 0"),
        (with_entry(|entry| entry.count = 0), "an empty span"),
        (
            with_entry(|entry| entry.offset = 0),
            "block inside the header",
        ),
        (
            with_entry(|entry| entry.byte_len += 4096),
            "block beyond the block area",
        ),
        (
            with_entry(|entry| {
                entry.first = u32::MAX;
                entry.count = 2;
            }),
            "overflowing span",
        ),
    ];
    for (crafted, what) in rejected {
        assert!(!crafted_opens(&crafted), "{what}");
    }
}

#[test]
fn a_gap_between_blocks_is_rejected() {
    let block = one_block();
    let mut crafted = valid_crafted();
    crafted.folder_count = 5;
    crafted.entries.push(CraftedEntry {
        offset: u64::try_from(SEGMENT_HEADER_BYTES).expect("header bytes fit u64"),
        byte_len: u32::try_from(block.bytes.len()).expect("block len fits u32"),
        first: 3,
        count: 2,
        name_count: block.name_count,
    });
    assert!(!crafted_opens(&crafted));
    crafted.entries[1].first = 2;
    crafted.folder_count = 4;
    assert!(crafted_opens(&crafted), "contiguous blocks may share bytes");
}

#[test]
fn a_discarded_writer_leaves_no_temp_file() {
    let fixture = fixture();
    let mut writer = NamesFileWriter::create(&names_path(&fixture)).expect("writer");
    let block = one_block();
    writer.append(block.stored(), 0).expect("append");
    assert!(temp_path(&names_path(&fixture)).exists());
    writer.discard();
    assert!(!temp_path(&names_path(&fixture)).exists());
    assert!(!names_path(&fixture).exists());

    let blocked = fixture.root().join("file");
    fs::write(&blocked, b"x").expect("file");
    assert!(NamesFileWriter::create(&blocked.join(NAMES_FILE)).is_err());
}

#[test]
fn the_legacy_spill_sits_beside_the_names_file_and_removal_tolerates_absence() {
    let fixture = fixture();
    let path = spill_path(&names_path(&fixture));
    assert!(path.to_string_lossy().ends_with(SPILL_SUFFIX));
    assert_eq!(
        path.file_name().and_then(|name| name.to_str()),
        Some("file-names.bin.building")
    );
    fs::create_dir_all(path.parent().expect("dir")).expect("dir");
    fs::write(&path, b"stale content").expect("stale spill");
    remove_if_present(&path).expect("removed");
    assert!(!path.exists());
    remove_if_present(&path).expect("already gone is fine");
    assert!(remove_if_present(fixture.root()).is_err());
}
