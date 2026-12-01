//! The fleet-stop view over the LAN (S29-04).
//!
//! The AI page owns the stop-the-fleet control: a latch file that tells every
//! chat on this machine to finish and stop, and a history file recording each
//! press. That state lives in `vitals-agents`, which the desktop reads over
//! IPC. A phone or the hub cannot — this module is the read-only LAN surface
//! over the same state, so a client that is not the desktop can still see
//! whether the fleet has been told to stop and what the last stops did.
//!
//! # Available is not armed
//!
//! `vitals_agents::fleet::status` answers `armed: false` on a machine with no
//! agentq state, which reads like "the fleet is running" and is not the same
//! fact as "this machine keeps no agentq state at all". The wire carries an
//! explicit [`FleetView::available`] flag so a client can tell the two apart,
//! in the same spirit as every other `None`-not-`0` field in this crate.
//!
//! Nothing here can arm or clear the latch: those stay a control action on the
//! AI page, and this route is read scope.

use serde::{Deserialize, Serialize};
use vitals_core::agents::{FleetStopRecord, FleetStopStatus};

use crate::agents::redact_text;

/// How many recorded stops the route returns: the recent history, not the
/// whole file. The latch is what matters; the history is context for the last
/// few presses.
pub const HISTORY_LIMIT: usize = 20;

/// The fleet-stop state a non-desktop client reads: the latch and the recent
/// recorded stops.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FleetView {
    /// Whether this machine keeps any agentq state at all. `false` means the
    /// latch and the history are simply not available here, which is **not**
    /// the same as "available and never armed" and must never be shown as one.
    pub available: bool,
    /// The latch and what it is holding. `null` exactly when `available` is
    /// `false`.
    pub status: Option<FleetStopStatus>,
    /// The last [`HISTORY_LIMIT`] recorded stops, newest first.
    pub history: Vec<FleetStopRecord>,
}

/// Builds the view from this machine's agentq state.
///
/// Reads `agentq status -All` and measures every chat, so the router calls it
/// on a blocking thread. Read-only: nothing here can arm or clear the latch.
#[must_use]
pub fn view() -> FleetView {
    if vitals_agents::agentq::default_root().is_none() {
        return FleetView {
            available: false,
            status: None,
            history: Vec::new(),
        };
    }
    FleetView {
        available: true,
        status: vitals_agents::fleet::status().map(redact_status),
        history: redact_history(vitals_agents::fleet::history(HISTORY_LIMIT)),
    }
}

/// A reason is typed by hand and a target is a repository path or a chat id,
/// so scrub both exactly as `/api/v1/agents` scrubs its free text: a pasted
/// token or a home directory must not reach an unpaired device.
fn redact_status(mut status: FleetStopStatus) -> FleetStopStatus {
    status.reason = status.reason.map(|reason| redact_text(&reason));
    status
}

fn redact_history(records: Vec<FleetStopRecord>) -> Vec<FleetStopRecord> {
    records
        .into_iter()
        .map(|mut record| {
            record.reason = redact_text(&record.reason);
            record.target = record.target.map(|target| redact_text(&target));
            record
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{redact_history, redact_status};
    use vitals_core::agents::{FleetStopRecord, FleetStopStatus};

    /// A reason is typed by hand and a target is a repository path or a chat
    /// id, so both are scrubbed where they leave the machine. The route hands
    /// a provider's output straight to the wire and trusts this to have run.
    #[test]
    fn a_reason_and_a_target_carrying_a_home_directory_are_redacted() {
        let status = redact_status(FleetStopStatus {
            armed: true,
            armed_at: Some("2026-12-01T00:00:00Z".to_owned()),
            reason: Some(r"handoff C:\Users\dragos\proj".to_owned()),
            lanes_held: 0,
            active_chats: None,
        });
        assert_eq!(status.reason.as_deref(), Some(r"handoff ~\proj"));

        let history = redact_history(vec![FleetStopRecord {
            at: "2026-12-01T00:00:00Z".to_owned(),
            kind: vitals_core::agents::FleetStopKind::Stop,
            scope: "repo".to_owned(),
            target: Some(r"C:\Users\dragos\gh\vitals".to_owned()),
            reason: "restart".to_owned(),
            reached: Some(3),
            active_before: Some(5),
            state: vitals_core::agents::FleetStopState::Sent,
            cloud_cost: None,
        }]);
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].target.as_deref(), Some(r"~\gh\vitals"));
        // An ordinary reason is left alone.
        assert_eq!(history[0].reason, "restart");
    }
}
