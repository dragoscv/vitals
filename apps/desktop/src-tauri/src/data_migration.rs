//! One-time move of the frontend's stored files when the app identifier
//! changes (ADR 0057: the Mac build adopts the iOS record's bundle id,
//! `app.vitals.desktop` -> `app.vitals.ios`, so the app can be a universal
//! purchase with the iPhone app).
//!
//! The Tauri identifier is also the key of the directory the frontend store
//! writes to: `%APPDATA%\<identifier>\` on Windows and
//! `~/Library/Application Support/<identifier>/` on macOS. Changing the
//! identifier relocates it, so without this an upgraded install comes up with
//! no settings and no dashboard layout. The Rust backend's own data lives under
//! `%LOCALAPPDATA%\Vitals` (see [`crate::state::data_dir`]), which does not
//! change, so it is not moved here.
//!
//! Idempotent: the move happens once, when the new directory does not yet exist
//! and the old one does. A second run finds the new directory present and does
//! nothing, and a fresh install (no old directory) does nothing.

use std::path::{Path, PathBuf};

/// The identifier the app used before ADR 0057.
const OLD_IDENTIFIER: &str = "app.vitals.desktop";
/// The identifier it uses now (the iOS record's bundle id).
const NEW_IDENTIFIER: &str = "app.vitals.ios";

/// The files worth carrying. Anything else under the old directory (the
/// `WebView2` cache) is rebuilt on first run and is deliberately left behind.
const CARRIED: &[&str] = &["settings.json", "dashboard.json"];

/// The base directory the identifier folder sits in, per platform.
#[must_use]
pub fn base_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA").map(PathBuf::from)
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from)
    }
}

/// Runs the move if this machine needs it. Best effort: a failure leaves the
/// app starting with empty settings rather than refusing to start, and is
/// logged so it is not silent.
pub fn run_if_needed() {
    let Some(base) = base_dir() else {
        return;
    };
    let old = base.join(OLD_IDENTIFIER);
    let new = base.join(NEW_IDENTIFIER);
    match migrate(&old, &new) {
        Ok(0) => {}
        Ok(n) => tracing::info!(files = n, "carried settings to the new app identifier"),
        Err(error) => {
            tracing::warn!(%error, "could not carry settings to the new app identifier");
        }
    }
}

/// Copies [`CARRIED`] from `old` to `new`, returning how many files were
/// copied.
///
/// `Ok(0)` means there was nothing to do: `new` already exists (a previous run,
/// or a fresh user who never had the old identifier), or `old` is not there.
/// `new` is created only once at least one file is found to copy, so an old
/// directory holding nothing relevant does not leave an empty new one behind.
///
/// # Errors
/// A filesystem error creating `new` or copying a file.
pub fn migrate(old: &Path, new: &Path) -> std::io::Result<usize> {
    if !old.is_dir() || new.exists() {
        return Ok(0);
    }
    let present: Vec<&str> = CARRIED
        .iter()
        .copied()
        .filter(|name| old.join(name).is_file())
        .collect();
    if present.is_empty() {
        return Ok(0);
    }
    std::fs::create_dir_all(new)?;
    let mut carried = 0;
    for name in present {
        std::fs::copy(old.join(name), new.join(name))?;
        carried += 1;
    }
    Ok(carried)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vitals-mig-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn the_carried_files_move_and_nothing_else_does() {
        let root = scratch("move");
        let old = root.join(OLD_IDENTIFIER);
        let new = root.join(NEW_IDENTIFIER);
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("settings.json"), b"{\"a\":1}").unwrap();
        std::fs::write(old.join("dashboard.json"), b"[]").unwrap();
        std::fs::write(old.join("EBWebView"), b"cache").unwrap();

        assert_eq!(migrate(&old, &new).unwrap(), 2);
        assert_eq!(
            std::fs::read(new.join("settings.json")).unwrap(),
            b"{\"a\":1}"
        );
        assert!(new.join("dashboard.json").is_file());
        assert!(
            !new.join("EBWebView").exists(),
            "the webview cache is not carried"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_second_run_is_a_no_op_so_an_upgraded_install_is_not_overwritten() {
        let root = scratch("idempotent");
        let old = root.join(OLD_IDENTIFIER);
        let new = root.join(NEW_IDENTIFIER);
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("settings.json"), b"old").unwrap();
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join("settings.json"), b"new").unwrap();

        assert_eq!(
            migrate(&old, &new).unwrap(),
            0,
            "an existing new directory is left alone"
        );
        assert_eq!(std::fs::read(new.join("settings.json")).unwrap(), b"new");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_fresh_install_with_no_old_directory_does_nothing() {
        let root = scratch("fresh");
        let old = root.join(OLD_IDENTIFIER);
        let new = root.join(NEW_IDENTIFIER);
        assert_eq!(migrate(&old, &new).unwrap(), 0);
        assert!(!new.exists(), "no empty new directory is created");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn an_old_directory_with_nothing_relevant_leaves_no_new_directory_behind() {
        let root = scratch("empty");
        let old = root.join(OLD_IDENTIFIER);
        let new = root.join(NEW_IDENTIFIER);
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("EBWebView"), b"cache").unwrap();
        assert_eq!(migrate(&old, &new).unwrap(), 0);
        assert!(!new.exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
