//! The helper's non-privileged half: the command-pipe contract, its framing
//! and its validation, plus the pipe client.
//!
//! The binary is the service host; this library is the part another crate can
//! link — the app side, and the tests. Nothing here touches hardware or opens
//! a privileged handle: [`pipe`] is a named pipe, [`framing`] is arithmetic on
//! a byte buffer, and [`protocol`] is validation. Keeping the privileged work
//! out of the library means linking it cannot pull a device write into an
//! unprivileged process.

pub mod framing;
pub mod pipe;
pub mod protocol;

pub use pipe::{Client, PIPE_NAME, Server};
