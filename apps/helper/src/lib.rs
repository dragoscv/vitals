//! The helper's non-privileged half: the command-pipe contract, its framing
//! and its validation, plus the pipe client.
//!
//! The binary is the service host; this library is the part another crate can
//! link — the app side, and the tests. Nothing here touches hardware or opens
//! a privileged handle: [`pipe`] is a named pipe, [`framing`] is arithmetic on
//! a byte buffer, and [`protocol`] is validation. Keeping the privileged work
//! out of the library means linking it cannot pull a device write into an
//! unprivileged process.

use std::path::PathBuf;

pub mod framing;
pub mod pipe;
pub mod protocol;

pub use pipe::{Client, PIPE_NAME, Server};

/// Windows service name of the elevated helper.
pub const SERVICE_NAME: &str = "vitals-helper";

/// The sub-directory of Program Files the helper installs into. Admin-only, so
/// neither the pipe's SID record nor the restore journal can be forged by the
/// unelevated user the service acts for.
pub const INSTALL_DIR_NAME: &str = "Vitals Helper";

/// The file recording the SID the command pipe is narrowed to at install time.
///
/// Written by `vitals-helper install --user-sid <S-1-5-…>`; read at bind time.
/// Absent, the pipe falls back to the coarse rule (see
/// [`pipe::command_pipe_sddl`]) so an un-installed helper still works.
pub const PIPE_USER_SID_FILE: &str = "pipe-user-sid.txt";

/// The helper's install directory, `<Program Files>/Vitals Helper`.
///
/// `ProgramFiles` rather than `ProgramFiles(x86)` or a per-user path: the
/// directory is created by an administrator, so its contents cannot be altered
/// by the user the service runs for.
#[must_use]
pub fn install_dir() -> Option<PathBuf> {
    std::env::var_os("ProgramFiles").map(|base| PathBuf::from(base).join(INSTALL_DIR_NAME))
}
