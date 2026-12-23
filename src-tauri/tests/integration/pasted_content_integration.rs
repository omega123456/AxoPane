use std::fs;

use crate::common::fs_fixtures::{TempTree, path_text};
use axopane_lib::fs::FsError;
use axopane_lib::ops::available_name;
use axopane_lib::pasted_content::{PastedContent, image_outranks_text, save_pasted_content};

const PNG_BYTES: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1A, b'\n'];

fn pasted_text(text: &str) -> PastedContent {
    PastedContent::Text(text.to_string())
}

#[test]
fn saves_text_unchanged_as_a_utf8_text_file() {
    let fixture = TempTree::new();
    let text = "první řádek\r\nsecond line\n";

    let entry =
        save_pasted_content(&path_text(fixture.root()), &pasted_text(text)).expect("save text");

    assert_eq!(entry.name, "Pasted text.txt");
    assert_eq!(entry.size_bytes, Some(text.len() as u64));
    let saved = fs::read_to_string(fixture.root().join("Pasted text.txt")).expect("read text");
    assert_eq!(saved, text);
}

#[test]
fn saves_a_picture_as_a_png_file() {
    let fixture = TempTree::new();
    let picture = PastedContent::Png(PNG_BYTES.to_vec());

    let entry = save_pasted_content(&path_text(fixture.root()), &picture).expect("save picture");

    assert_eq!(entry.name, "Pasted image.png");
    let saved = fs::read(fixture.root().join("Pasted image.png")).expect("read picture");
    assert_eq!(saved, PNG_BYTES);
}

#[test]
fn numbers_repeated_pastes_instead_of_overwriting() {
    let fixture = TempTree::new();
    let parent = path_text(fixture.root());

    let names = ["first", "second", "third"].map(|text| {
        save_pasted_content(&parent, &pasted_text(text))
            .expect("save text")
            .name
    });

    assert_eq!(
        names,
        [
            "Pasted text.txt",
            "Pasted text (1).txt",
            "Pasted text (2).txt"
        ]
    );
    let first = fs::read_to_string(fixture.root().join("Pasted text.txt")).expect("read text");
    assert_eq!(first, "first");
}

#[test]
fn reports_a_missing_destination_folder() {
    let fixture = TempTree::new();
    let missing_folder = path_text(&fixture.root().join("missing"));

    let error = save_pasted_content(&missing_folder, &pasted_text("notes")).expect_err("missing");

    assert!(matches!(error, FsError::Io(_)));
}

#[test]
fn a_picture_wins_only_over_blank_text_or_a_lone_web_address() {
    for text in [
        "",
        " \n",
        "https://example.com/cat.png",
        " http://example.com \n",
    ] {
        assert!(image_outranks_text(text), "text {text:?}");
    }
    for text in [
        "Total\t42",
        "see https://example.com",
        "https://example.com is down",
    ] {
        assert!(!image_outranks_text(text), "text {text:?}");
    }
}

#[test]
fn keeps_a_free_name_and_numbers_a_taken_one() {
    let fixture = TempTree::new();
    assert_eq!(available_name(fixture.root(), "notes.txt"), "notes.txt");

    fixture.write("notes.txt", "x");
    assert_eq!(available_name(fixture.root(), "notes.txt"), "notes (1).txt");
}
