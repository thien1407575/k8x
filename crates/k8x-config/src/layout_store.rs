//! CS-31a: the `layout.json` byte store (Zone A). RED STUB — fails closed.

use std::path::Path;

use crate::error::ConfigError;

/// The only file this store ever reads or writes, inside the settings dir.
pub const LAYOUT_FILE_NAME: &str = "layout.json";

/// Stub: always refuses.
pub fn read_layout_bytes(_dir: &Path) -> Result<Option<Vec<u8>>, ConfigError> {
    Err(ConfigError::NotWritable {
        message: "layout store not implemented".to_owned(),
    })
}

/// Stub: always refuses.
pub fn write_layout_bytes(_dir: &Path, _bytes: &[u8]) -> Result<(), ConfigError> {
    Err(ConfigError::NotWritable {
        message: "layout store not implemented".to_owned(),
    })
}
