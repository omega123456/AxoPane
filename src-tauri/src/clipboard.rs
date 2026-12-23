use std::fmt;

use crate::pasted_content::PastedContent;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipboardMode {
    Copy,
    Move,
}

#[derive(Debug)]
pub struct ClipboardError {
    message: String,
}

impl ClipboardError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl fmt::Display for ClipboardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ClipboardError {}

pub struct ClipboardFiles {
    pub mode: ClipboardMode,
    pub paths: Vec<String>,
}

impl ClipboardFiles {
    fn empty() -> Self {
        Self {
            mode: ClipboardMode::Copy,
            paths: Vec::new(),
        }
    }
}

pub fn write_paths(mode: ClipboardMode, paths: &[String]) -> Result<(), ClipboardError> {
    if paths.is_empty() {
        return clear();
    }

    if paths.iter().any(|path| path.trim().is_empty()) {
        return Err(ClipboardError::new("clipboard paths must not be empty"));
    }

    #[cfg(all(windows, not(feature = "test-utils")))]
    {
        windows_impl::write_paths(mode, paths)
    }

    #[cfg(all(not(windows), not(feature = "test-utils")))]
    {
        cross_platform_impl::write_paths(mode, paths)
    }

    #[cfg(feature = "test-utils")]
    {
        let _ = (mode, paths);
        Ok(())
    }
}

pub fn read_paths() -> Result<ClipboardFiles, ClipboardError> {
    #[cfg(not(feature = "test-utils"))]
    {
        read_impl::read_paths()
    }

    #[cfg(feature = "test-utils")]
    {
        Ok(ClipboardFiles::empty())
    }
}

pub fn read_content() -> Result<Option<PastedContent>, ClipboardError> {
    #[cfg(not(feature = "test-utils"))]
    {
        read_impl::read_content()
    }

    #[cfg(feature = "test-utils")]
    {
        Ok(None)
    }
}

pub fn clear() -> Result<(), ClipboardError> {
    #[cfg(all(windows, not(feature = "test-utils")))]
    {
        windows_impl::clear()
    }

    #[cfg(all(not(windows), not(feature = "test-utils")))]
    {
        cross_platform_impl::clear()
    }

    #[cfg(feature = "test-utils")]
    {
        Ok(())
    }
}

#[cfg(not(feature = "test-utils"))]
fn clipboard_error(error: Box<dyn std::error::Error + Send + Sync>) -> ClipboardError {
    ClipboardError::new(error.to_string())
}

#[cfg(not(feature = "test-utils"))]
mod read_impl {
    use super::{ClipboardError, ClipboardFiles, ClipboardMode, clipboard_error};
    use crate::pasted_content::{PastedContent, image_outranks_text, is_blank};
    use clipboard_rs::common::RustImage;
    use clipboard_rs::{Clipboard, ClipboardContext, ContentFormat};

    #[cfg(windows)]
    const PNG_FORMAT: &str = "PNG";
    #[cfg(target_os = "macos")]
    const PNG_FORMAT: &str = "public.png";
    #[cfg(not(any(windows, target_os = "macos")))]
    const PNG_FORMAT: &str = "image/png";

    pub(super) fn read_content() -> Result<Option<PastedContent>, ClipboardError> {
        let context = ClipboardContext::new().map_err(clipboard_error)?;
        let text = context.get_text().unwrap_or_default();

        let prefers_image = context.has(ContentFormat::Image) && image_outranks_text(&text);
        if prefers_image {
            return read_png(&context).map(|png_bytes| Some(PastedContent::Png(png_bytes)));
        }
        if is_blank(&text) {
            return Ok(None);
        }
        Ok(Some(PastedContent::Text(text)))
    }

    fn read_png(context: &ClipboardContext) -> Result<Vec<u8>, ClipboardError> {
        let original_png = context.get_buffer(PNG_FORMAT).unwrap_or_default();
        if !original_png.is_empty() {
            return Ok(original_png);
        }

        let converted_png = context
            .get_image()
            .and_then(|image| image.to_png())
            .map_err(clipboard_error)?;
        Ok(converted_png.get_bytes().to_vec())
    }

    pub(super) fn read_paths() -> Result<ClipboardFiles, ClipboardError> {
        let context = ClipboardContext::new().map_err(clipboard_error)?;

        let paths = context.get_files().unwrap_or_default();
        if paths.is_empty() {
            return Ok(ClipboardFiles::empty());
        }

        Ok(ClipboardFiles {
            mode: read_mode(),
            paths,
        })
    }

    #[cfg(windows)]
    fn read_mode() -> ClipboardMode {
        super::windows_impl::read_preferred_effect()
    }

    #[cfg(not(windows))]
    fn read_mode() -> ClipboardMode {
        ClipboardMode::Copy
    }
}

#[cfg(all(not(windows), not(feature = "test-utils")))]
mod cross_platform_impl {
    use super::{ClipboardError, ClipboardMode, clipboard_error};
    use clipboard_rs::{Clipboard, ClipboardContext};

    pub(super) fn write_paths(mode: ClipboardMode, paths: &[String]) -> Result<(), ClipboardError> {
        let _ = mode;

        ClipboardContext::new()
            .map_err(clipboard_error)?
            .set_files(paths.to_vec())
            .map_err(clipboard_error)
    }

    pub(super) fn clear() -> Result<(), ClipboardError> {
        ClipboardContext::new()
            .map_err(clipboard_error)?
            .clear()
            .map_err(clipboard_error)
    }
}

#[cfg(all(windows, not(feature = "test-utils")))]
#[path = "clipboard/windows_impl.rs"]
mod windows_impl;
