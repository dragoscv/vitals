//! Cloud build workspaces that are still costing money, and the one verb that
//! stops them (DC-037).
//!
//! A warm devcloud workspace is a VM in `codai-training` that bills while it
//! runs. `agentq cloud -Status -Json` lists them and their state, and
//! `agentq cloud -Ws <ws> -Suspend` suspends one. Vitals reads the former so
//! the fleet-stop control can also stop the work that keeps billing after a
//! reboot, and calls the latter to do it.
//!
//! # A number that cannot be measured is not a zero
//!
//! The same rule that governs every metric in this project governs this list.
//! A workspace the CLI did not report is unknown, never "stopped": a document
//! that is missing, empty or malformed yields an **empty list**, and
//! [`charging`] treats a state it does not recognise — including an absent one
//! — as still charging. What this rules out is the expensive failure: a false
//! all-clear that leaves a VM billing because a parse dropped a row. Only an
//! explicit `stopped` or `suspended` stops the charge.
//!
//! # How the CLI is run
//!
//! Never in-process: the script lives in the user's profile and runs with the
//! user's rights, exactly like every other agentq verb ([`crate::actions`]).
//! Arguments are a vector, never a joined string, so a workspace name cannot
//! become a second command, and each call carries a deadline ([`LIST_TIMEOUT`],
//! [`SUSPEND_TIMEOUT`]) so a wedged `gcloud` cannot hold a caller for ever.
//! There are no sleeps and no retry loops — a call that did not answer is an
//! empty list or a failed suspend, and the caller decides what to do next.

use std::path::PathBuf;
use std::time::Duration;

use crate::actions::{bin_in, run_script};

/// The shell the agentq scripts are run with, as everywhere else in the crate.
const SHELL: &str = "pwsh";

/// How long `-Status -Json` may run. It performs one `gcloud compute
/// instances describe` per workspace plus a couple of storage reads, so a
/// cold `gcloud` accounts for most of it.
pub const LIST_TIMEOUT: Duration = Duration::from_secs(60);

/// How long one `-Suspend` may run: a single `gcloud` VM operation.
pub const SUSPEND_TIMEOUT: Duration = Duration::from_secs(60);

/// The two states that cost nothing. Everything else — `running`, `busy`,
/// `idle`, `suspending`, and any state neither the CLI nor this app knows —
/// is still billing (see [`is_charging`]).
const FREE_STATES: [&str; 2] = ["stopped", "suspended"];

/// One cloud build workspace, as the local agentq CLI reports it.
///
/// Internal to the agent layer: the Tauri command exposes only a count, so
/// this never crosses the wire and needs no `ts_rs` binding. Every field is a
/// `String`, and every field is optional in the document, so a row the CLI
/// reported with a missing field is kept — an absent state stays charging —
/// rather than dropped.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudJob {
    /// The workspace name the CLI knows it by (`codai`, `vitals-win`, …).
    #[serde(default)]
    pub ws: String,
    /// The VM that backs it (`ws-<ws>`).
    #[serde(default)]
    pub vm: String,
    /// The GCP project the VM lives in.
    #[serde(default)]
    pub project: String,
    /// The GCP zone the VM lives in.
    #[serde(default)]
    pub zone: String,
    /// The state the CLI reported: `running`, `busy`, `idle`, `suspended`,
    /// `stopped`, `suspending` or `unknown`. Empty when the CLI named none,
    /// which [`is_charging`] reads as still charging.
    #[serde(default)]
    pub state: String,
}

/// The top-level document: an object whose only field this app reads is
/// `workspaces`. `unavailable`, `v` and `at` are ignored, and a missing
/// `workspaces` key is an empty list rather than an error.
#[derive(Debug, serde::Deserialize)]
struct Document {
    #[serde(default)]
    workspaces: Vec<CloudJob>,
}

/// Parses the CLI's `-Status -Json` document.
///
/// A document that is not a JSON object, has no `workspaces` array, or is not
/// valid JSON at all yields an empty list — never a panic and never a
/// fabricated "nothing is billing". A row with a missing field is kept with
/// that field empty, so an unrecognised state still counts in [`charging`].
#[must_use]
pub fn parse_status(json: &str) -> Vec<CloudJob> {
    serde_json::from_str::<Document>(json)
        .map(|doc| doc.workspaces)
        .unwrap_or_default()
}

/// Asks the local `agentq cloud` CLI for the workspaces.
///
/// Empty when the CLI is not installed, cannot be started, exits non-zero, or
/// answers with a document that does not parse. Empty is a measurement
/// ("nothing was reported"), never an assertion that nothing is billing:
/// callers that need certainty must not read it as an all-clear.
#[must_use]
pub fn list() -> Vec<CloudJob> {
    let Some(script) = cloud_script() else {
        return Vec::new();
    };
    let args = vec!["-Status".to_owned(), "-Json".to_owned()];
    match run_script(&script, SHELL, &args, LIST_TIMEOUT) {
        Ok(outcome) if outcome.ok => parse_status(&outcome.output),
        _ => Vec::new(),
    }
}

/// How many of these are still costing money: every state except `stopped` and
/// `suspended` (see [`is_charging`] for why an unknown state counts).
#[must_use]
pub fn charging(jobs: &[CloudJob]) -> u32 {
    u32::try_from(jobs.iter().filter(|job| is_charging(job)).count()).unwrap_or(u32::MAX)
}

/// Suspends one workspace by name. `true` when the CLI reported success
/// (exit 0); `false` for a malformed name, a missing CLI, or a non-zero exit.
#[must_use]
pub fn suspend(ws: &str) -> bool {
    if !ws_ok(ws) {
        return false;
    }
    let Some(script) = cloud_script() else {
        return false;
    };
    let args = vec!["-Ws".to_owned(), ws.to_owned(), "-Suspend".to_owned()];
    run_script(&script, SHELL, &args, SUSPEND_TIMEOUT).is_ok_and(|outcome| outcome.ok)
}

/// Suspends every workspace that is still charging, and reports how many were
/// suspended. A workspace whose suspend fails is not counted, so the number is
/// what was actually stopped, not what was attempted.
#[must_use]
pub fn suspend_charging() -> u32 {
    let jobs = list();
    let mut stopped = 0_u32;
    for job in &jobs {
        if is_charging(job) && suspend(&job.ws) {
            stopped += 1;
        }
    }
    stopped
}

/// Whether one workspace is still costing money.
///
/// Case-insensitive, and deliberately open: only an explicit `stopped` or
/// `suspended` stops the charge. An `idle` VM is up and billing (the whole
/// reason this slice exists), and a state this app does not recognise — or
/// none at all — is assumed to cost money too, because the expensive mistake
/// is a false all-clear, not a needless suspend of something already down.
fn is_charging(job: &CloudJob) -> bool {
    let state = job.state.trim().to_ascii_lowercase();
    !FREE_STATES.contains(&state.as_str())
}

/// `agentq-cloud.ps1` under the user's own profile folder, or `None` when it
/// is not installed.
fn cloud_script() -> Option<PathBuf> {
    let profile = profile_dir()?;
    let script = bin_in(&profile).join("agentq-cloud.ps1");
    script.is_file().then_some(script)
}

/// The user profile folder. The crates are OS-agnostic, so this reads the
/// environment the way [`crate::agentq::default_root`] does; a machine with
/// neither variable has no profile to resolve and nothing is run.
fn profile_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

/// A workspace name the CLI could act on: agentq never produces anything
/// outside `[A-Za-z0-9-_.:]`, and an empty or flag-like value is a mistake.
/// Checked before the shell, so a stray quote or `;` never reaches pwsh.
fn ws_ok(ws: &str) -> bool {
    !ws.is_empty()
        && ws.len() <= 64
        && ws
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The exact document `agentq cloud -Status -Json` printed on 2026-12-01
    /// (captured live). Embedded rather than synthesised: it is the real
    /// shape, field order included, so a change in the CLI's output shows up
    /// as a failing test here rather than a silent empty list in the app.
    const CAPTURED: &str = r#"{"v":1,"at":"2026-12-01T00:51:28.6040138Z","workspaces":[{"ws":"agentq","vm":"ws-agentq","project":"codai-training","zone":"europe-west4-a","state":"suspended","heartbeatAt":"2026-12-01T00:45:51.9510000Z","heartbeatAgeSec":342,"idleSec":2524,"queueDepth":0},{"ws":"brivio","vm":"ws-brivio","project":"codai-training","zone":"europe-west4-a","state":"idle","heartbeatAt":"2026-12-01T00:51:29.8220000Z","heartbeatAgeSec":13,"idleSec":92,"queueDepth":0},{"ws":"caelia","vm":"ws-caelia","project":"codai-training","zone":"europe-west4-a","state":"stopped","heartbeatAt":"2026-11-28T01:34:28.2300000Z","heartbeatAgeSec":256642,"idleSec":null,"queueDepth":0}]}"#;

    fn job(state: &str) -> CloudJob {
        CloudJob {
            ws: "w".into(),
            vm: "ws-w".into(),
            project: "p".into(),
            zone: "z".into(),
            state: state.into(),
        }
    }

    #[test]
    fn the_real_captured_document_parses_into_its_three_workspaces_and_states() {
        let jobs = parse_status(CAPTURED);
        assert_eq!(jobs.len(), 3, "three workspaces in the captured document");
        let states: Vec<&str> = jobs.iter().map(|j| j.state.as_str()).collect();
        assert_eq!(states, ["suspended", "idle", "stopped"]);
        // The other fields come through too, not just the state.
        assert_eq!(jobs[1].ws, "brivio");
        assert_eq!(jobs[1].vm, "ws-brivio");
        assert_eq!(jobs[1].project, "codai-training");
        assert_eq!(jobs[1].zone, "europe-west4-a");
    }

    #[test]
    fn a_malformed_empty_or_non_object_document_yields_no_workspaces_and_never_panics() {
        for bad in [
            "",
            "   ",
            "not json at all",
            "[]",
            "42",
            "\"a string\"",
            "{}",
            r#"{"workspaces": 5}"#,
            r#"{"workspaces": [1, 2]}"#,
        ] {
            assert!(parse_status(bad).is_empty(), "should be empty: {bad:?}");
        }
    }

    #[test]
    fn charging_counts_idle_and_running_but_not_stopped_or_suspended_and_an_unknown_state_still_charges()
     {
        let jobs = vec![
            job("running"),
            job("busy"),
            job("idle"),
            job("suspending"),
            job("stopped"),
            job("suspended"),
            // case-insensitive: the CLI's casing is not this app's contract
            job("RUNNING"),
            job("Stopped"),
            job("Suspended"),
            // anything this app does not recognise must still count as charging
            job("weird"),
            job(""),
            job("unknown"),
        ];
        assert_eq!(
            charging(&jobs),
            8,
            "running/busy/idle/suspending/RUNNING/weird/empty/unknown are all charging; \
             stopped, suspended and their other-cased forms are not"
        );
    }
}
