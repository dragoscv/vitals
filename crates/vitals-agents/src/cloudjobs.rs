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

use vitals_core::agents::CloudCost;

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
    /// The machine type the VM runs (`c4d-standard-16`, …), which is what a cost
    /// needs. Empty when the CLI's row does not carry one, which is what every
    /// row said before 2026-12-01 - see [`prices`] on why that widens a cost to
    /// a range instead of inventing a figure.
    #[serde(default)]
    pub machine_type: String,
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

/// The list price of an hour of the machine types this machine's cloud build
/// workspaces use, and what those prices do not include.
pub mod prices {
    /// The machine types in use on 2026-12-01, with the USD list price of one
    /// hour of each.
    ///
    /// Source: `codai`'s `apps/jobs/src/jobs/devcloud-cost-watch.ts`
    /// (`BAKED_PRICES`, the Cloud Billing Catalog USD list fetched 2026-10-19
    /// and refreshed live daily by that job), applied through that job's own
    /// `vmHourly()` (`vcpu * core_price + ramGb * ram_price`), with the RAM per
    /// type read from `gcloud compute machine-types describe` on 2026-12-01 and
    /// the types themselves from `gcloud compute instances list` the same day.
    ///
    /// What the numbers leave out, all of which the real bill includes: the
    /// Windows Server licence (0.046 USD per vCPU-hour, which makes the Windows
    /// `ws-vitals-win` 1.5130 USD per hour), attached disks, and suspended-VM
    /// RAM (0.000256164 USD per GB-hour). They are a list-price snapshot, not an
    /// invoice, which is why every message built from them says "at list
    /// prices".
    const HOURLY_USD: [(&str, f64); 5] = [
        ("c4d-standard-16", 0.777),
        ("c4d-standard-32", 1.554),
        ("c4d-highcpu-32", 1.3191),
        ("c4d-highcpu-64", 2.6381),
        ("c4-standard-16", 0.9567),
    ];

    /// The cheapest and the dearest hour in the table, in USD.
    ///
    /// This bounds a cost the app cannot pin down: the CLI it reads reports a
    /// workspace's state but not its machine type, so an exact figure per
    /// workspace is unavailable and a bound is the honest answer. The two ends
    /// collapse into one number the day the type is reported.
    #[must_use]
    pub fn bounds_usd() -> (f64, f64) {
        HOURLY_USD.iter().fold(
            (f64::INFINITY, f64::NEG_INFINITY),
            |(lo, hi), (_, price)| (lo.min(*price), hi.max(*price)),
        )
    }

    /// The machine types the table covers, cheapest-priced first as written.
    #[must_use]
    pub fn known_types() -> Vec<&'static str> {
        HOURLY_USD.iter().map(|(name, _)| *name).collect()
    }

    /// The price of one hour of a machine type, or `None` for a type the table
    /// does not know - an unknown type must widen a cost, never default it.
    #[must_use]
    pub fn hourly_usd(machine_type: &str) -> Option<f64> {
        HOURLY_USD
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case(machine_type.trim()))
            .map(|(_, price)| *price)
    }
}

/// What suspending a set of workspaces saved, from the machine type of each.
///
/// One figure when every type is known, and a range around the unknowns when
/// any is not: a workspace whose type the CLI did not report is worth between
/// the cheapest and the dearest type in use, and pretending otherwise would put
/// a made-up number on a bill. `None` for an empty set - nothing suspended is
/// not a saving of zero.
#[must_use]
pub fn cost_from_types<'a>(types: impl Iterator<Item = Option<&'a str>>) -> Option<CloudCost> {
    let (mut min, mut max, mut any) = (0.0_f64, 0.0_f64, false);
    for kind in types {
        any = true;
        if let Some(price) = kind.and_then(prices::hourly_usd) {
            min += price;
            max += price;
        } else {
            let (lo, hi) = prices::bounds_usd();
            min += lo;
            max += hi;
        }
    }
    any.then_some(CloudCost {
        min_usd_per_hour: min,
        max_usd_per_hour: max,
    })
}

/// Suspends every workspace that is still charging, and reports how many were
/// suspended and what they were costing. A workspace whose suspend fails is not
/// counted, so the number is what was actually stopped, not what was attempted.
///
/// The cost is a range rather than one figure for the reason [`prices`] gives,
/// and `None` when nothing was suspended - which is not the same as "nothing
/// was billing": see [`list`] on why an empty answer is a measurement.
#[must_use]
pub fn suspend_charging() -> (u32, Option<CloudCost>) {
    let jobs = list();
    let mut suspended: Vec<&CloudJob> = Vec::new();
    for job in &jobs {
        if is_charging(job) && suspend(&job.ws) {
            suspended.push(job);
        }
    }
    let stopped = u32::try_from(suspended.len()).unwrap_or(u32::MAX);
    if suspended.is_empty() {
        return (0, None);
    }
    // Each workspace is priced by the machine type its row reported. When the
    // CLI does not report one the range widens by the cheapest and dearest type
    // in the table rather than a number nobody measured.
    let cost = cost_from_types(
        suspended
            .iter()
            .map(|job| Some(job.machine_type.as_str()).filter(|t| !t.is_empty())),
    );
    (stopped, cost)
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

    /// The price table is a snapshot of a file in another repository, so pin
    /// what the message depends on: the bound a toast prints. A price that
    /// drifts silently makes every "no longer billing" figure wrong, and the
    /// bound is the only number this app is willing to state.
    #[test]
    fn the_price_table_bounds_an_hour_of_a_workspace() {
        let (min, max) = prices::bounds_usd();
        assert!((min - 0.777).abs() < 1e-9, "cheapest hour moved: {min}");
        assert!((max - 2.6381).abs() < 1e-9, "dearest hour moved: {max}");
        assert_eq!(prices::known_types().len(), 5, "the machine types in use");
        assert!(min < max, "two ends, because the type is not reported");
    }

    /// A cost is one figure when every machine type is known and a range when
    /// any is not: the unknown one is worth somewhere between the cheapest and
    /// the dearest type in use, and never an invented number.
    #[test]
    fn a_cost_is_exact_only_when_every_machine_type_is_known() {
        assert_eq!(cost_from_types(std::iter::empty()), None);

        // Both known: one figure, the sum of the two tables prices.
        let known = cost_from_types([Some("c4d-standard-16"), Some("c4-standard-16")].into_iter())
            .expect("two workspaces");
        assert!((known.min_usd_per_hour - (0.777 + 0.9567)).abs() < 1e-9);
        assert_eq!(known.min_usd_per_hour, known.max_usd_per_hour);

        // One unknown: the range opens by that workspace's cheapest and dearest.
        let mixed =
            cost_from_types([Some("c4d-standard-16"), None].into_iter()).expect("two workspaces");
        assert!((mixed.min_usd_per_hour - (0.777 + 0.777)).abs() < 1e-9);
        assert!((mixed.max_usd_per_hour - (0.777 + 2.6381)).abs() < 1e-9);

        // A type the table does not know is unknown, not free.
        let stranger = cost_from_types([Some("c9d-mega-128")].into_iter()).expect("one workspace");
        assert!(stranger.min_usd_per_hour > 0.0);
        assert!(stranger.min_usd_per_hour < stranger.max_usd_per_hour);
    }

    /// The CLI's row carries the machine type as `machineType`, which is what
    /// makes an exact cost possible at all.
    #[test]
    fn the_status_document_reports_each_workspace_machine_type() {
        let doc = r#"{"v":1,"workspaces":[{"ws":"codai","state":"idle","machineType":"c4d-highcpu-64"}]}"#;
        let jobs = parse_status(doc);
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].machine_type, "c4d-highcpu-64");
        // An older document without the field is unknown, never a default type.
        let older = parse_status(r#"{"workspaces":[{"ws":"codai","state":"idle"}]}"#);
        assert!(older[0].machine_type.is_empty());
    }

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
            // Empty, like every row the CLI wrote before 2026-12-01.
            machine_type: String::new(),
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
