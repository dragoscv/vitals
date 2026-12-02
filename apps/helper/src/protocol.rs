//! Request parsing, validation and dispatch for the command pipe.
//!
//! The protocol between the app and the helper is [`vitals_ipc::Command`] and
//! [`vitals_ipc::CommandResult`] — this module adds no wire type of its own,
//! so there is one definition of every command rather than two that drift.
//!
//! ## Validate before acting, and here act on nothing
//!
//! [`handle_request`] is the whole inbound path: parse, then validate, then
//! dispatch. A command is only ever handed to [`dispatch`] as a
//! [`Validated`], a value that can be produced **only** by [`validate`], so a
//! request that has not passed validation cannot reach an actuating arm even
//! by mistake. In this slice there are no actuating arms: every command that
//! validates is answered as not-yet-implemented, and `ping` alone is acted
//! on. The point is that the *ordering* is fixed before anything that does
//! work is added behind it — the first command to actually touch the machine
//! inherits the order rather than having to be trusted to follow it.

use vitals_ipc::protocol::ErrorKind;
use vitals_ipc::{Command, CommandResult};

/// The highest duty, in percent, the helper will accept for a fan.
///
/// The protocol carries a fan duty as a bare `u32`; this is the ceiling the
/// helper enforces on the way in, independently of whatever the app clamped
/// on the way out. A count above it is refused with a typed reason, not
/// clamped silently — a value the caller did not ask for is a value nobody
/// can explain later.
pub const DUTY_PERCENT_MAX: u32 = 100;

/// Why a request was not carried out.
///
/// Kept as a typed reason, with the wire translation in [`Self::to_result`],
/// so a caller can tell "that is not a command" from "that command's number is
/// out of range" without reading an error string. The message is for the log
/// and the user; the variant is what the app branches on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The bytes were not a well-formed request: not JSON, missing the `op`
    /// field, or shaped wrongly for the command it named.
    Malformed(String),
    /// A syntactically valid request naming a command this helper does not
    /// know.
    UnknownCommand(String),
    /// A known command whose numeric field is outside the range that may be
    /// written.
    OutOfRange {
        field: &'static str,
        value: u32,
        max: u32,
    },
}

impl Refusal {
    /// The reply the client receives for this refusal.
    pub fn to_result(&self) -> CommandResult {
        match self {
            Self::Malformed(reason) => CommandResult::Error {
                message: format!("malformed request: {reason}"),
                kind: ErrorKind::Refused,
            },
            Self::UnknownCommand(op) => CommandResult::Error {
                message: format!("unknown command: {op}"),
                kind: ErrorKind::Unsupported,
            },
            Self::OutOfRange { field, value, max } => CommandResult::Error {
                message: format!("{field} {value} is outside the allowed range 0..={max}"),
                kind: ErrorKind::Refused,
            },
        }
    }
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Malformed(reason) => write!(f, "malformed request: {reason}"),
            Self::UnknownCommand(op) => write!(f, "unknown command: {op}"),
            Self::OutOfRange { field, value, max } => {
                write!(f, "{field} {value} is outside the allowed range 0..={max}")
            }
        }
    }
}

/// A command that has passed [`validate`].
///
/// Its field is private and it is constructed in exactly one place, so the
/// only way to obtain one is to validate: [`dispatch`] cannot be reached with
/// an unchecked command.
#[derive(Debug, Clone)]
pub struct Validated(Command);

impl Validated {
    /// The command that was validated.
    pub fn command(&self) -> &Command {
        &self.0
    }
}

/// A command the unprivileged library cannot carry out but the privileged
/// binary that links it can.
///
/// The library deliberately holds no driver code, so a command that touches
/// the machine is handed to an [`Actor`] the binary supplies. Returning
/// `None` means "not mine" and the command falls through to [`dispatch`].
pub type Actor = fn(&Validated) -> Option<CommandResult>;

/// Parses one request payload.
///
/// The `op` tag is read first so an unknown command is reported as exactly
/// that — a typed [`Refusal::UnknownCommand`] naming it — rather than as a
/// serde message about a missing variant. `serde_json` exposes no structured
/// "unknown variant" classification, so the one error that means *unknown
/// command* is recognised by its own wording; everything else that fails to
/// parse is [`Refusal::Malformed`]. The distinction is pinned by a test, so a
/// serde change that reflows the message is caught rather than silently
/// reclassified.
///
/// # Errors
/// [`Refusal::Malformed`] for anything that is not a request, and
/// [`Refusal::UnknownCommand`] for a well-formed request naming a command the
/// helper does not know.
pub fn parse_request(bytes: &[u8]) -> Result<Command, Refusal> {
    let value: serde_json::Value = serde_json::from_slice(bytes)
        .map_err(|error| Refusal::Malformed(format!("not a JSON request: {error}")))?;
    let op = value
        .get("op")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);

    match serde_json::from_value::<Command>(value) {
        Ok(command) => Ok(command),
        Err(error) => {
            let reason = error.to_string();
            if reason.contains("unknown variant") {
                Err(Refusal::UnknownCommand(
                    op.unwrap_or_else(|| "<unknown>".to_owned()),
                ))
            } else {
                Err(Refusal::Malformed(reason))
            }
        }
    }
}

/// Checks a parsed command against the rules the helper enforces itself.
///
/// # Errors
/// [`Refusal::OutOfRange`] when a duty or power figure is outside its range.
pub fn validate(command: Command) -> Result<Validated, Refusal> {
    if let Some(value) = percentage(&command)
        && value > DUTY_PERCENT_MAX
    {
        return Err(Refusal::OutOfRange {
            field: "percent",
            value,
            max: DUTY_PERCENT_MAX,
        });
    }
    Ok(Validated(command))
}

/// Answers a validated command.
///
/// Only `ping` is implemented: the rest are *accepted* — they reached here,
/// so they are known and in range — and then refused as not yet implemented,
/// which is the honest answer for a host whose dispatcher is still being
/// built. Nothing here reads or writes the machine.
pub fn dispatch(validated: &Validated) -> CommandResult {
    match validated.command() {
        Command::Ping => CommandResult::Ok,
        command => CommandResult::Error {
            message: format!(
                "{} is understood and was validated, but is not implemented in this slice",
                command.audit_name()
            ),
            kind: ErrorKind::Unsupported,
        },
    }
}

/// The whole inbound path: parse, validate, then let `actor` try first.
///
/// This is what the pipe server calls on every frame.
pub fn handle_request_with(bytes: &[u8], actor: Actor) -> CommandResult {
    let command = match parse_request(bytes) {
        Ok(command) => command,
        Err(refusal) => return refusal.to_result(),
    };
    match validate(command) {
        Ok(validated) => actor(&validated).unwrap_or_else(|| dispatch(&validated)),
        Err(refusal) => refusal.to_result(),
    }
}

/// [`handle_request_with`] with no actor: every command falls to [`dispatch`],
/// which implements only `ping`. Kept for callers that hold no privileged
/// arms.
pub fn handle_request(bytes: &[u8]) -> CommandResult {
    handle_request_with(bytes, |_| None)
}

/// The `percent` field of any command that carries one, for range checking.
///
/// Both hardware-percentage commands share the `0..=100` rule, so they are
/// matched together: a rule enforced on one and not the other is the kind of
/// gap a later command slips through.
fn percentage(command: &Command) -> Option<u32> {
    match command {
        Command::SetFanDuty { percent, .. } | Command::SetGpuPowerLimit { percent, .. } => {
            Some(*percent)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// The `ErrorKind` of a refusal reply, or `None` for a non-error reply.
    fn refusal_kind(result: &CommandResult) -> Option<ErrorKind> {
        match result {
            CommandResult::Error { kind, .. } => Some(*kind),
            _ => None,
        }
    }

    #[test]
    fn a_ping_is_answered_with_ok() {
        assert_eq!(handle_request(br#"{"op":"ping"}"#), CommandResult::Ok);
    }

    #[test]
    fn an_unknown_command_is_refused_and_named_in_the_reason() {
        let result = handle_request(br#"{"op":"frobnicate-the-fans"}"#);
        match result {
            CommandResult::Error { message, kind } => {
                assert_eq!(kind, ErrorKind::Unsupported);
                assert!(
                    message.contains("frobnicate-the-fans"),
                    "the refusal must name the command: {message:?}"
                );
            }
            other => panic!("an unknown command was not refused: {other:?}"),
        }
    }

    #[test]
    fn a_fan_duty_outside_the_allowed_range_is_refused_at_both_ends() {
        // Above the maximum, at the boundary and at the far end of the type.
        for percent in [DUTY_PERCENT_MAX + 1, u32::MAX] {
            let request = format!(
                r#"{{"op":"set-fan-duty","sensor_id":"System 4 Pump","percent":{percent}}}"#
            );
            let result = handle_request(request.as_bytes());
            assert_eq!(
                refusal_kind(&result),
                Some(ErrorKind::Refused),
                "a duty of {percent} was not refused: {result:?}"
            );
        }

        // Below the minimum. `percent` is a `u32`, so the wire value out of
        // range at the low end is a negative number, which serde refuses
        // before validation is reached. Either way the request is refused
        // with a reason; it is never clamped.
        let below = br#"{"op":"set-fan-duty","sensor_id":"System 4 Pump","percent":-1}"#;
        assert_eq!(
            refusal_kind(&handle_request(below)),
            Some(ErrorKind::Refused),
            "a negative duty was not refused"
        );
    }

    #[test]
    fn a_fan_duty_inside_the_allowed_range_reaches_dispatch() {
        // 0 and 100 are both accepted by validation, so the reply is the
        // dispatch answer (not implemented), not a refusal: this proves the
        // range check admits its own endpoints.
        for percent in [0, 100] {
            let request = format!(
                r#"{{"op":"set-fan-duty","sensor_id":"System 4 Pump","percent":{percent}}}"#
            );
            let result = handle_request(request.as_bytes());
            assert_eq!(
                refusal_kind(&result),
                Some(ErrorKind::Unsupported),
                "a duty of {percent} should validate and then be reported unimplemented: {result:?}"
            );
        }
    }

    #[test]
    fn a_request_that_is_not_json_is_refused() {
        assert_eq!(
            refusal_kind(&handle_request(b"not a request")),
            Some(ErrorKind::Refused)
        );
    }

    #[test]
    fn a_request_without_a_command_field_is_refused() {
        assert_eq!(
            refusal_kind(&handle_request(br#"{"command":"ping"}"#)),
            Some(ErrorKind::Refused)
        );
    }

    #[test]
    fn a_command_that_fails_validation_yields_no_validated_command() {
        let out_of_range = Command::SetFanDuty {
            sensor_id: "System 4 Pump".to_owned(),
            percent: DUTY_PERCENT_MAX + 1,
        };
        assert!(
            validate(out_of_range).is_err(),
            "an out-of-range duty must not produce a Validated"
        );

        // And in range it does, which is what makes the rejection meaningful.
        let in_range = Command::SetFanDuty {
            sensor_id: "System 4 Pump".to_owned(),
            percent: 40,
        };
        assert!(validate(in_range).is_ok());
    }

    #[test]
    fn the_same_duty_rule_applies_to_every_percentage_command() {
        // A rule enforced on one percentage command and not the other is the
        // gap a later addition slips through.
        let gpu = Command::SetGpuPowerLimit {
            gpu_index: 0,
            percent: DUTY_PERCENT_MAX + 1,
        };
        assert!(validate(gpu).is_err());
    }
}
