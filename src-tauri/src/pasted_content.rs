use std::path::Path;

use crate::fs::{DirectoryEntry, FsError, canonicalize_dir, create_file_with_contents};
use crate::ops::available_name;

const TEXT_FILE_NAME: &str = "Pasted text.txt";
const IMAGE_FILE_NAME: &str = "Pasted image.png";
const WEB_ADDRESS_PREFIXES: [&str; 2] = ["http://", "https://"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PastedContent {
    Text(String),
    Png(Vec<u8>),
}

impl PastedContent {
    fn default_file_name(&self) -> &'static str {
        match self {
            Self::Text(_) => TEXT_FILE_NAME,
            Self::Png(_) => IMAGE_FILE_NAME,
        }
    }

    fn bytes(&self) -> &[u8] {
        match self {
            Self::Text(text) => text.as_bytes(),
            Self::Png(png_bytes) => png_bytes,
        }
    }
}

pub fn image_outranks_text(text: &str) -> bool {
    is_blank(text) || is_single_web_address(text)
}

pub fn is_blank(text: &str) -> bool {
    text.trim().is_empty()
}

fn is_single_web_address(text: &str) -> bool {
    let address = text.trim();
    let has_web_prefix = WEB_ADDRESS_PREFIXES
        .iter()
        .any(|prefix| address.starts_with(prefix));
    has_web_prefix && !address.contains(char::is_whitespace)
}

pub fn save_pasted_content(
    destination_dir: &str,
    content: &PastedContent,
) -> Result<DirectoryEntry, FsError> {
    let directory = canonicalize_dir(Path::new(destination_dir))?;
    let name = available_name(&directory, content.default_file_name());
    create_file_with_contents(destination_dir, &name, content.bytes())
}
