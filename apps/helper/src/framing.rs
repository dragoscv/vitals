//! The command pipe's frame format: a length-prefixed message, size-capped.
//!
//! A pipe connected to a process running as SYSTEM is an untrusted boundary:
//! whatever arrives on it may have been written by a process that is not the
//! app. The length prefix is therefore treated as a *claim* to be checked, not
//! a size to be trusted. A frame that declares more than [`MAX_FRAME_BYTES`]
//! is refused **before** the buffer is allocated, so a hostile or broken
//! prefix cannot make the privileged process reserve gigabytes on a whim.
//!
//! The framing is deliberately transport-free: [`encode_frame`],
//! [`decode_frame`] and the size check are pure and unit-tested, and
//! [`read_frame`] / [`write_frame`] are thin adapters over any
//! [`Read`](std::io::Read) / [`Write`](std::io::Write). A frame is
//! `len:u32` little-endian, then `len` bytes of payload — the payload is the
//! JSON of a [`vitals_ipc::Command`] request or a
//! [`vitals_ipc::CommandResult`] reply.

use std::io::{self, Read, Write};

/// Width of the length prefix, in bytes.
pub const LENGTH_PREFIX_BYTES: usize = 4;

/// Hard maximum payload size for one frame.
///
/// A command is a few hundred bytes at most; 64 KiB is two orders of
/// magnitude of headroom over the largest one and small enough that a bad
/// length prefix costs nothing. It is a hard cap, not a hint: both the reader
/// and the writer refuse a frame over it rather than truncating or growing.
pub const MAX_FRAME_BYTES: usize = 64 * 1024;

/// Why a frame could not be produced or understood.
#[derive(Debug)]
pub enum FrameError {
    /// The length prefix declared a payload larger than [`MAX_FRAME_BYTES`].
    /// Raised before any buffer for the payload is allocated.
    TooLarge { declared: usize },
    /// Fewer bytes arrived than the frame needs — a short header, or a body
    /// that ended before its declared length. A partially arrived message is
    /// refused, never partly delivered: half a command is not a command.
    Truncated { expected: usize, got: usize },
    /// The peer closed cleanly before a frame began. Distinct from
    /// [`Self::Truncated`]: nothing was promised, so this is an ordinary end
    /// of a connection, not a damaged message.
    Eof,
    /// The underlying transport failed.
    Io(io::Error),
}

impl std::fmt::Display for FrameError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooLarge { declared } => write!(
                f,
                "frame declared {declared} bytes, over the {MAX_FRAME_BYTES}-byte maximum"
            ),
            Self::Truncated { expected, got } => {
                write!(
                    f,
                    "frame is truncated: expected {expected} bytes, got {got}"
                )
            }
            Self::Eof => write!(f, "the connection ended before a frame began"),
            Self::Io(error) => write!(f, "transport error: {error}"),
        }
    }
}

impl std::error::Error for FrameError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            _ => None,
        }
    }
}

impl From<io::Error> for FrameError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

/// Encodes `payload` as one frame.
///
/// # Errors
/// [`FrameError::TooLarge`] when `payload` is longer than [`MAX_FRAME_BYTES`],
/// so a caller cannot construct a frame the reader is guaranteed to refuse.
pub fn encode_frame(payload: &[u8]) -> Result<Vec<u8>, FrameError> {
    if payload.len() > MAX_FRAME_BYTES {
        return Err(FrameError::TooLarge {
            declared: payload.len(),
        });
    }
    let mut frame = Vec::with_capacity(LENGTH_PREFIX_BYTES + payload.len());
    // `payload.len()` has already passed the cap, so this cast cannot truncate.
    frame.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    frame.extend_from_slice(payload);
    Ok(frame)
}

/// Decodes the first frame in `frame`, ignoring any trailing bytes (which, on
/// a byte stream, belong to the frame after it).
///
/// # Errors
/// [`FrameError::TooLarge`] when the declared length exceeds the cap, checked
/// before the payload is inspected; [`FrameError::Truncated`] when `frame` is
/// shorter than the header, or than the payload it declares.
pub fn decode_frame(frame: &[u8]) -> Result<Vec<u8>, FrameError> {
    if frame.len() < LENGTH_PREFIX_BYTES {
        return Err(FrameError::Truncated {
            expected: LENGTH_PREFIX_BYTES,
            got: frame.len(),
        });
    }
    let declared = u32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]) as usize;
    if declared > MAX_FRAME_BYTES {
        return Err(FrameError::TooLarge { declared });
    }
    if frame.len() < LENGTH_PREFIX_BYTES + declared {
        return Err(FrameError::Truncated {
            expected: LENGTH_PREFIX_BYTES + declared,
            got: frame.len(),
        });
    }
    Ok(frame[LENGTH_PREFIX_BYTES..LENGTH_PREFIX_BYTES + declared].to_vec())
}

/// Reads exactly one frame from `reader`.
///
/// # Errors
/// [`FrameError::Eof`] when the reader ends before a length prefix begins;
/// [`FrameError::TooLarge`] when the prefix declares more than
/// [`MAX_FRAME_BYTES`] — refused before the payload buffer is allocated;
/// [`FrameError::Truncated`] when the header or the payload ends early;
/// [`FrameError::Io`] when the transport itself fails.
pub fn read_frame<R: Read>(reader: &mut R) -> Result<Vec<u8>, FrameError> {
    let mut header = [0u8; LENGTH_PREFIX_BYTES];
    let got = fill(reader, &mut header)?;
    if got == 0 {
        return Err(FrameError::Eof);
    }
    if got < LENGTH_PREFIX_BYTES {
        return Err(FrameError::Truncated {
            expected: LENGTH_PREFIX_BYTES,
            got,
        });
    }

    let declared = u32::from_le_bytes(header) as usize;
    if declared > MAX_FRAME_BYTES {
        return Err(FrameError::TooLarge { declared });
    }
    // Only reachable once `declared` has passed the cap above, so the
    // allocation is bounded by `MAX_FRAME_BYTES` whatever the prefix said.
    let mut payload = vec![0u8; declared];
    let got = fill(reader, &mut payload)?;
    if got < declared {
        return Err(FrameError::Truncated {
            expected: declared,
            got,
        });
    }
    Ok(payload)
}

/// Writes `payload` as one frame.
///
/// # Errors
/// [`FrameError::TooLarge`] for a payload over the cap, so the writer and the
/// reader agree on what a valid frame is; [`FrameError::Io`] when the
/// transport fails before every byte is written.
pub fn write_frame<W: Write>(writer: &mut W, payload: &[u8]) -> Result<(), FrameError> {
    let frame = encode_frame(payload)?;
    writer.write_all(&frame)?;
    writer.flush()?;
    Ok(())
}

/// Fills `buffer` from `reader`, tolerating short reads and `Interrupted`,
/// and returns how many bytes were placed. A zero return is a clean end.
fn fill<R: Read>(reader: &mut R, buffer: &mut [u8]) -> Result<usize, FrameError> {
    let mut filled = 0;
    while filled < buffer.len() {
        match reader.read(&mut buffer[filled..]) {
            Ok(0) => break,
            Ok(count) => filled += count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(FrameError::Io(error)),
        }
    }
    Ok(filled)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use std::io::Cursor;

    #[test]
    fn a_frame_round_trips_through_encode_and_decode() {
        let payload = br#"{"op":"ping"}"#;
        let encoded = encode_frame(payload).expect("encode");
        assert_eq!(decode_frame(&encoded).expect("decode"), payload);

        let mut reader = Cursor::new(encoded);
        assert_eq!(read_frame(&mut reader).expect("read"), payload);
    }

    #[test]
    fn a_frame_of_exactly_the_maximum_is_accepted() {
        let payload = vec![0x5A_u8; MAX_FRAME_BYTES];
        let encoded = encode_frame(&payload).expect("encode at the cap");
        assert_eq!(
            decode_frame(&encoded).expect("decode at the cap"),
            payload,
            "a frame of exactly the maximum must survive the round trip"
        );
    }

    #[test]
    fn a_frame_larger_than_the_maximum_is_refused_before_it_is_allocated() {
        // A prefix of u32::MAX with a tiny body. If the reader allocated the
        // declared size before checking the cap, this would try to reserve
        // four gigabytes; it must refuse on the prefix alone.
        let mut hostile = u32::MAX.to_le_bytes().to_vec();
        hostile.extend_from_slice(b"tiny body");

        let mut reader = Cursor::new(hostile.clone());
        assert!(matches!(
            read_frame(&mut reader),
            Err(FrameError::TooLarge { .. })
        ));
        assert!(matches!(
            decode_frame(&hostile),
            Err(FrameError::TooLarge { .. })
        ));
    }

    #[test]
    fn encoding_a_payload_over_the_maximum_is_refused() {
        let payload = vec![0u8; MAX_FRAME_BYTES + 1];
        assert!(matches!(
            encode_frame(&payload),
            Err(FrameError::TooLarge { .. })
        ));
    }

    #[test]
    fn a_truncated_frame_is_refused_rather_than_partially_applied() {
        let encoded = encode_frame(b"hello, this is a command").expect("encode");

        let short_body = &encoded[..encoded.len() - 3];
        assert!(matches!(
            decode_frame(short_body),
            Err(FrameError::Truncated { .. })
        ));

        let short_header = &encoded[..2];
        assert!(matches!(
            decode_frame(short_header),
            Err(FrameError::Truncated { .. })
        ));

        let mut reader = Cursor::new(short_body.to_vec());
        assert!(matches!(
            read_frame(&mut reader),
            Err(FrameError::Truncated { .. })
        ));
    }

    #[test]
    fn an_empty_stream_ends_with_eof_rather_than_a_truncated_frame() {
        let mut empty = Cursor::new(Vec::new());
        assert!(matches!(read_frame(&mut empty), Err(FrameError::Eof)));
    }
}
