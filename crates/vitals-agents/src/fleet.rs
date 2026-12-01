//! The fleet-stop feature: who is working right now, and the one switch that
//! tells the whole fleet to finish and stop.
//!
//! # Two halves
//!
//! [`active_chats`] measures the chats another agent is running — the
//! transcripts VS Code writes, unioned with agentq's own registry so a chat
//! that never touched a transcript store is still listed. The only honest
//! signal that a chat is *working* is a **measured** byte growth of its
//! transcript across a sampling window: a chat that was merely flushed, or
//! one whose file the OS touched, must read as idle. Growth is therefore
//! computed against a baseline cached from a previous call in a
//! process-global, never by sleeping inside the read.
//!
//! [`stop`], [`status`] and [`clear`] own the fleet-stop **latch**, the
//! single source of truth for whether the fleet has been told to stop. The
//! latch file (`fleet-stop.json`) is what the editor hooks read
//! (`FleetStop.ps1`), so it survives message pruning and is armed *before*
//! the broadcast is attempted — a broadcast that cannot be delivered still
//! stops every chat the next time its hook runs.
//!
//! # What is never done here
//!
//! Nothing reads message content; a transcript is measured by size, not
//! parsed. Nothing blocks: a store that is missing or unreadable is skipped,
//! and a `pwsh` that hangs is killed at its own deadline. No `unwrap`/`expect`
//! outside tests, so a hostile or half-written file cannot panic a reader.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use vitals_core::agents::{
    CloudCost, FleetChat, FleetStopKind, FleetStopRecord, FleetStopResult, FleetStopState,
    FleetStopStatus, MachineOutcome,
};

use crate::actions::run_script;
use crate::agentq;
use crate::cloudjobs;
use crate::time::{iso_from_ms, mtime_ms, now_ms};

/// The shell the agentq scripts are run with, as everywhere else in the crate.
const SHELL: &str = "pwsh";
/// A transcript must grow within a window at least this long to count as
/// working; two samples 2 s apart say nothing, and polling must not shrink the
/// window into a false negative.
const GROWTH_WINDOW: Duration = Duration::from_secs(5);
/// How long the agentq broadcast (`ask`) may run.
const BROADCAST_TIMEOUT: Duration = Duration::from_secs(15);
/// How long `agentq status -All` may run.
const STATUS_TIMEOUT: Duration = Duration::from_secs(10);
/// Used when the caller arms the stop without a reason.
const DEFAULT_REASON: &str = "the owner asked the fleet to stop";

/// The message every chat receives. The `[STOP FLEET]` prefix is what the
/// hooks and the inbox scan look for.
const STOP_DIRECTIVE: &str = "Finish or shelve the step in flight, START NOTHING NEW, commit, \
     land what is ready, write the handoff and the continuation prompt, release any lane, then \
     STOP.";

/// Cached transcript size and the instant it was sampled, keyed by path.
type GrowthCache = HashMap<PathBuf, (u64, Instant)>;

/// One baseline per transcript, shared across reads in this process.
static GROWTH: OnceLock<Mutex<GrowthCache>> = OnceLock::new();

/// A transcript row before it is merged with agentq's registry.
struct RawChat {
    id: String,
    client: String,
    path: Option<PathBuf>,
    size: u64,
    idle_seconds: u64,
    /// The workspace folder this transcript belongs to, normalised, when
    /// `workspace.json` named one. It is the only link between a chat and a
    /// repository: a transcript id is a chat UUID while a registry key is
    /// `term-<pid>`, so the ids never match and the folder has to.
    folder: Option<String>,
}

/// What agentq's registry knows about a session, keyed by its session key.
struct RegistryRow {
    client: Option<String>,
    repo: Option<String>,
    cwd: Option<String>,
    last_seen_ms: Option<u64>,
}

/// Every chat another agent is running on this machine, working ones included.
///
/// Rows come from the VS Code transcript stores and are unioned with agentq's
/// registry: a registry entry with no transcript still produces a row (so a
/// chat whose transcript store this build cannot see is never lost), and a
/// transcript is attributed a repository when the registry names the same
/// session. Sorted by id so two reads of the same machine agree.
#[must_use]
pub fn active_chats() -> Vec<FleetChat> {
    let now = now_ms();
    let registry = read_registry_rows();
    // One workspace folder can hold several chats, and its repo is whatever the
    // registry says a session with that cwd is doing, so folder -> repo is the
    // attribution the ids cannot give.
    let mut by_folder: HashMap<String, String> = HashMap::new();
    for row in registry.values() {
        if let (Some(cwd), Some(repo)) = (row.cwd.as_deref(), row.repo.as_deref()) {
            by_folder.insert(normalize_folder(cwd), repo.to_owned());
        }
    }
    let mut out: Vec<FleetChat> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    for raw in scan_transcripts(now) {
        let attributed = registry.get(&raw.id);
        let (working, grew_bytes) = match &raw.path {
            Some(path) => growth_global(path, raw.size),
            None => (false, 0),
        };
        let repo = attributed.and_then(|r| r.repo.clone()).or_else(|| {
            raw.folder
                .as_deref()
                .and_then(|f| by_folder.get(f).cloned())
        });
        seen.insert(raw.id.clone());
        out.push(FleetChat {
            id: raw.id,
            client: attributed
                .and_then(|r| r.client.clone())
                .unwrap_or(raw.client),
            repo,
            working,
            idle_seconds: raw.idle_seconds,
            grew_bytes,
        });
    }

    for (id, row) in &registry {
        if seen.contains(id) {
            continue;
        }
        let idle_seconds = row
            .last_seen_ms
            .map_or(0, |ms| now.saturating_sub(ms) / 1000);
        out.push(FleetChat {
            id: id.clone(),
            client: row.client.clone().unwrap_or_else(|| "agentq".to_owned()),
            repo: row.repo.clone(),
            working: false,
            idle_seconds,
            grew_bytes: 0,
        });
    }

    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// Arms the fleet-stop latch and broadcasts the stop.
///
/// The latch is written first, so the stop takes effect through the hooks even
/// when the broadcast cannot be delivered. `scope` is `all`, `repo` or `chat`;
/// a `repo`/`chat` scope additionally sends the message to `repo:<target>` /
/// `session:<target>` on top of the `any` broadcast. The returned
/// [`FleetStopResult::armed`] is always `true`; `reached` and `message_id`
/// come from agentq's own report and are absent when agentq is not installed.
#[must_use]
pub fn stop(
    scope: &str,
    target: Option<&str>,
    reason: &str,
    include_cloud: bool,
) -> FleetStopResult {
    let reason = reason.trim();
    let reason = if reason.is_empty() {
        DEFAULT_REASON
    } else {
        reason
    };
    // The "Y" of "X of Y": how many chats were working when the stop was asked
    // for, read before the latch arms so the history keeps the number the press
    // was actually made against.
    let active_before = working_count();
    // One clock reading for the latch, the row and the completion, so the row
    // can be completed by its own `at` and nothing has to be passed between the
    // two calls.
    let at = iso_from_ms(now_ms());

    if let Some(root) = agentq::default_root() {
        if let Err(e) = write_latch(&root, true, reason, &at) {
            tracing::warn!(error = %e, "fleet-stop latch could not be written");
        }
        // The row is written BEFORE the broadcast. The press is the event, and
        // telling a whole fleet takes seconds: writing the row afterwards left
        // the history looking empty for about fifteen seconds after a stop was
        // pressed (measured 2026-12-01). `state: sending` is what is true here,
        // and `complete_history` fills in the reach when agentq answers.
        let record = FleetStopRecord {
            at: at.clone(),
            kind: FleetStopKind::Stop,
            scope: scope.to_owned(),
            target: target.map(str::to_owned),
            reason: reason.to_owned(),
            reached: None,
            state: FleetStopState::Sending,
            active_before,
            cloud_cost: None,
        };
        if let Err(e) = append_history(&root, &record) {
            tracing::warn!(error = %e, "fleet-stop history could not be appended");
        }
    }

    let message = format!("[STOP FLEET] {reason}. {STOP_DIRECTIVE}");
    let (message_id, reached) = broadcast(scope, target, &message);
    // No message id means agentq never answered, so no message went out. The
    // stop still took effect: the latch was written first and the hooks act on
    // it. That is why a failed row says the message was not delivered rather
    // than that the stop failed.
    let state = if message_id.is_some() {
        FleetStopState::Sent
    } else {
        FleetStopState::Failed
    };

    // Cloud workspaces are a separate machine from the chats: suspending one is
    // what stops it billing after this machine is rebooted, and it is only ever
    // done when the caller asked, because it interrupts whoever is using it.
    let (cloud_stopped, cloud_cost) = if include_cloud {
        cloudjobs::suspend_charging()
    } else {
        (0, None)
    };

    if let Some(root) = agentq::default_root()
        && let Err(e) = complete_history(&root, &at, reached, state, cloud_cost)
    {
        tracing::warn!(error = %e, "the fleet-stop row could not be completed");
    }

    FleetStopResult {
        armed: true,
        message_id,
        reached,
        scope: scope.to_owned(),
        cloud_stopped,
        cloud_cost,
        // Filled by the caller that also asked the other machines; a local stop
        // reports no machine rather than an empty success.
        machines: Vec::new(),
    }
}

/// Sends the stop to the owner's OTHER machines, one ssh command each, and
/// reports what each said.
///
/// This machine's latch does not reach another machine's chats: the latch is a
/// file and the hooks that read it run where the chat runs. So the remote stop
/// arms the same latch over there, through the same hook CLI
/// ([`crate::machines`] holds the list, the command and the reasons for both).
///
/// Empty when no machine is configured, which is a machine that has not opted
/// in rather than a machine that refused.
#[must_use]
pub fn arm_remote_machines() -> Vec<MachineOutcome> {
    crate::machines::arm_all()
}

/// Whether the growth window has a verdict at all: one sample cannot tell a
/// quiet chat from an unmeasured one, so a count taken then is unknown rather
/// than zero.
fn growth_measured() -> bool {
    let cache = GROWTH.get_or_init(|| Mutex::new(GrowthCache::new()));
    let Ok(guard) = cache.lock() else {
        // A poisoned lock means a previous sample panicked; an unknown count is
        // the honest answer rather than a confident zero.
        return false;
    };
    let now = Instant::now();
    // A verdict needs a baseline older than the window; anything younger would
    // only report the baseline itself.
    guard
        .values()
        .any(|(_, at)| now.duration_since(*at) >= GROWTH_WINDOW)
}

/// The working count, or `None` while the window cannot answer. Split out so a
/// test can pin the rule without waiting for a real window.
fn count_or_unknown(measured: bool, working: usize) -> Option<u32> {
    if !measured {
        return None;
    }
    Some(u32::try_from(working).unwrap_or(u32::MAX))
}

/// How many chats are working right now, or `None` while that cannot be told.
#[must_use]
pub fn working_count() -> Option<u32> {
    let working = active_chats().iter().filter(|c| c.working).count();
    count_or_unknown(growth_measured(), working)
}

/// The latch and what it is holding right now, or `None` on a machine that
/// keeps no agentq state at all. The distinction is the point: an unmeasured
/// latch and a measured "not armed" are different facts, and this app never
/// presents the first as the second.
#[must_use]
pub fn status() -> Option<FleetStopStatus> {
    let root = agentq::default_root()?;
    let (armed, armed_at, reason) = read_latch(&root);
    let lanes_held = count_held_lanes(&status_output());
    Some(FleetStopStatus {
        armed,
        armed_at,
        reason,
        lanes_held,
        active_chats: working_count(),
    })
}

/// Clears the latch so the fleet may start work again, and records the resume
/// beside the stop it answers. `true` when the latch was written; `false`
/// when there is no coordination directory to write to.
#[must_use]
pub fn clear(reason: &str) -> bool {
    let Some(root) = agentq::default_root() else {
        return false;
    };
    let reason = reason.trim();
    let at = iso_from_ms(now_ms());
    let wrote = write_latch(&root, false, reason, &at).is_ok();
    if wrote {
        let working = working_count();
        let record = FleetStopRecord {
            at: iso_from_ms(now_ms()),
            kind: FleetStopKind::Resume,
            scope: "all".to_owned(),
            target: None,
            reason: reason.to_owned(),
            reached: Some(0),
            state: FleetStopState::Sent,
            active_before: working,
            cloud_cost: None,
        };
        if let Err(e) = append_history(&root, &record) {
            tracing::warn!(error = %e, "the fleet-stop resume could not be recorded");
        }
    }
    wrote
}

// ── the history ────────────────────────────────────────────────────────

/// Appends one record of a stop to `fleet-stop-history.jsonl`, newest last.
fn append_history(root: &Path, record: &FleetStopRecord) -> std::io::Result<()> {
    use std::io::Write as _;
    fs::create_dir_all(root)?;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("fleet-stop-history.jsonl"))?;
    let body = serde_json::to_string(record).unwrap_or_default();
    writeln!(file, "{body}")
}

/// Completes the row a stop appended, once its broadcast has answered: sets the
/// reach and the state on the newest row still marked [`FleetStopState::Sending`]
/// whose `at` matches, and leaves every other line byte for byte as it was.
///
/// Written to a `.tmp` and renamed, so a reader never sees half a document -
/// the discipline the latch uses too, and why `history_from` reads one file
/// name and ignores the temporary one.
///
/// A row that is not there any more is not an error: the stop itself already
/// happened, and the history records it rather than governing it.
fn complete_history(
    root: &Path,
    at: &str,
    reached: u32,
    state: FleetStopState,
    cloud_cost: Option<CloudCost>,
) -> std::io::Result<()> {
    let path = root.join("fleet-stop-history.jsonl");
    let Ok(text) = fs::read_to_string(&path) else {
        return Ok(());
    };
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let mut completed = false;
    for line in lines.iter_mut().rev() {
        let Ok(mut record) = serde_json::from_str::<FleetStopRecord>(line) else {
            continue;
        };
        if record.at != at || record.state != FleetStopState::Sending {
            continue;
        }
        record.reached = Some(reached);
        record.state = state;
        record.cloud_cost = cloud_cost;
        *line = serde_json::to_string(&record).unwrap_or_else(|_| line.clone());
        completed = true;
        break;
    }
    if !completed {
        return Ok(());
    }
    let mut body = lines.join("\n");
    body.push('\n');
    let tmp = path.with_extension("jsonl.tmp");
    fs::write(&tmp, body)?;
    fs::rename(&tmp, &path)
}

/// The recorded stops, newest first, capped at `limit`. A missing file or a
/// malformed line is skipped, so a history written by an older build reads.
#[must_use]
pub fn history(limit: usize) -> Vec<FleetStopRecord> {
    let Some(root) = agentq::default_root() else {
        return Vec::new();
    };
    history_from(&root, limit)
}

/// Reads the recorded stops from one root. Split out of [history] so a test
/// can read a temp directory rather than the machine's own history.
fn history_from(root: &Path, limit: usize) -> Vec<FleetStopRecord> {
    let Ok(text) = fs::read_to_string(root.join("fleet-stop-history.jsonl")) else {
        return Vec::new();
    };
    let mut rows: Vec<FleetStopRecord> = text
        .lines()
        .filter_map(|line| serde_json::from_str::<FleetStopRecord>(line).ok())
        .collect();
    rows.reverse();
    rows.truncate(limit);
    rows
}

// ── the latch file ─────────────────────────────────────────────────────

/// Writes `fleet-stop.json` with the exact keys the hooks read: `armed`,
/// `at` (and `reason`, and `by: "vitals"` when arming). Written to a `.tmp`
/// and renamed, so a reader never sees half a document — the same discipline
/// agentq uses for every coord file, and why `read_json` ignores `*.json.tmp`.
fn write_latch(root: &Path, armed: bool, reason: &str, at: &str) -> std::io::Result<()> {
    fs::create_dir_all(root)?;
    let mut obj = serde_json::Map::new();
    obj.insert("v".to_owned(), serde_json::json!(1));
    obj.insert("armed".to_owned(), serde_json::json!(armed));
    obj.insert("at".to_owned(), serde_json::json!(at));
    if armed {
        obj.insert("by".to_owned(), serde_json::json!("vitals"));
    }
    obj.insert("reason".to_owned(), serde_json::json!(reason));
    let body = serde_json::Value::Object(obj).to_string();
    let tmp = root.join("fleet-stop.json.tmp");
    fs::write(&tmp, body)?;
    fs::rename(tmp, root.join("fleet-stop.json"))
}

/// Reads the latch. `armed` is `true` unless the file says otherwise — the
/// latch is a latch, and a file that exists but names no `armed` field is in
/// force. A missing file is the only honest "not armed".
fn read_latch(root: &Path) -> (bool, Option<String>, Option<String>) {
    let Some(v) = agentq::read_json(&root.join("fleet-stop.json")) else {
        return (false, None, None);
    };
    let armed = v
        .get("armed")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(true);
    let armed_at = v
        .get("at")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    let reason = v
        .get("reason")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    (armed, armed_at, reason)
}

// ── the broadcast ──────────────────────────────────────────────────────

/// Sends the stop to `any`, and for `repo`/`chat` also to the named target.
/// Returns the `any` broadcast's message id and reach.
fn broadcast(scope: &str, target: Option<&str>, message: &str) -> (Option<String>, u32) {
    let Some(script) = agentq_script() else {
        return (None, 0);
    };
    let (message_id, reached) = parse_ask(&ask(&script, "any", message));
    let scoped = match scope {
        "repo" => target.map(|t| format!("repo:{t}")),
        "chat" => target.map(|t| format!("session:{t}")),
        _ => None,
    };
    if let Some(to) = scoped {
        let _ = ask(&script, &to, message);
    }
    (message_id, reached)
}

/// One `agentq ask`. The message is a single argv element, never joined into a
/// shell string, so a reason with quotes or `;` cannot become a second command.
fn ask(script: &Path, to: &str, message: &str) -> String {
    let args = vec![
        "ask".to_owned(),
        "-To".to_owned(),
        to.to_owned(),
        "-Message".to_owned(),
        message.to_owned(),
    ];
    run_script(script, SHELL, &args, BROADCAST_TIMEOUT).map_or(String::new(), |o| o.output)
}

/// Pulls the message id and reach out of agentq's `asked <id> to any
/// (reachable: N live agents)` line. Anything else yields no id and zero.
fn parse_ask(output: &str) -> (Option<String>, u32) {
    const MARK: &str = "(reachable: ";
    for line in output.lines() {
        let Some(rest) = line.trim().strip_prefix("asked ") else {
            continue;
        };
        let id = rest.split_whitespace().next().map(str::to_owned);
        let Some(pos) = rest.find(MARK) else {
            return (id, 0);
        };
        let digits: String = rest[pos + MARK.len()..]
            .chars()
            .take_while(char::is_ascii_digit)
            .collect();
        return (id, digits.parse::<u32>().unwrap_or(0));
    }
    (None, 0)
}

/// `agentq status -All`, or an empty string when there is nothing to run.
fn status_output() -> String {
    let Some(script) = agentq_script() else {
        return String::new();
    };
    let args = vec!["status".to_owned(), "-All".to_owned()];
    run_script(&script, SHELL, &args, STATUS_TIMEOUT).map_or(String::new(), |o| o.output)
}

/// Counts the lanes a holder currently holds: lines where the second
/// whitespace-separated token is `HOLD` (`^\S+\s+HOLD\b`).
fn count_held_lanes(output: &str) -> u32 {
    let held = output
        .lines()
        .filter(|line| {
            let mut parts = line.split_whitespace();
            parts.next().is_some_and(|first| !first.is_empty())
                && parts
                    .next()
                    .is_some_and(|state| state.trim_end_matches([',', ';']) == "HOLD")
        })
        .count();
    u32::try_from(held).unwrap_or(u32::MAX)
}

/// `agentq.ps1` under the user's own profile folder.
fn agentq_script() -> Option<PathBuf> {
    let profile = profile_dir()?;
    let script = profile.join(".copilot").join("bin").join("agentq.ps1");
    script.is_file().then_some(script)
}

/// The user profile folder. The crates are OS-agnostic, so this reads the
/// environment the way `agentq::default_root` does; a machine with neither
/// variable has no profile to resolve and nothing is run.
fn profile_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

// ── the chats ──────────────────────────────────────────────────────────

/// agentq's `agents/*.json` registry, keyed by session.
fn read_registry_rows() -> HashMap<String, RegistryRow> {
    let mut map = HashMap::new();
    let Some(root) = agentq::default_root() else {
        return map;
    };
    for path in agentq::json_files(&root.join("agents")) {
        let Some(v) = agentq::read_json(&path) else {
            continue;
        };
        let Some(session) = agentq::s(&v, "session") else {
            continue;
        };
        map.insert(
            session,
            RegistryRow {
                client: agentq::s(&v, "client"),
                repo: agentq::s(&v, "repo"),
                cwd: agentq::s(&v, "cwd"),
                last_seen_ms: agentq::t(&v, "lastSeen"),
            },
        );
    }
    map
}

/// Every transcript in the two VS Code Copilot stores. On a machine without
/// `%APPDATA%` (any non-Windows host) there are no stores and the result is
/// empty — the crate still builds and tests everywhere.
fn scan_transcripts(now: u64) -> Vec<RawChat> {
    let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (client, edition) in [
        ("vscode-copilot-insiders", "Code - Insiders"),
        ("vscode-copilot", "Code"),
    ] {
        let storage = appdata.join(edition).join("User").join("workspaceStorage");
        collect_store(&storage, client, now, &mut out);
    }
    out
}

/// Walks one `<store>\<workspace>\GitHub.copilot-chat\transcripts` tree.
/// Missing directories and unreadable files are skipped, never fatal.
fn collect_store(storage: &Path, client: &str, now: u64, out: &mut Vec<RawChat>) {
    let Ok(workspaces) = fs::read_dir(storage) else {
        return;
    };
    for ws in workspaces.flatten() {
        let tdir = ws.path().join("GitHub.copilot-chat").join("transcripts");
        let folder = folder_of_workspace(&ws.path());
        let Ok(files) = fs::read_dir(&tdir) else {
            continue;
        };
        for f in files.flatten() {
            let path = f.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()).map(str::to_owned) else {
                continue;
            };
            let Ok(meta) = f.metadata() else {
                continue;
            };
            let mtime = mtime_ms(&meta).unwrap_or(now);
            out.push(RawChat {
                id,
                client: client.to_owned(),
                path: Some(path),
                size: meta.len(),
                idle_seconds: now.saturating_sub(mtime) / 1000,
                folder: folder.clone(),
            });
        }
    }
}

/// The workspace folder named by `<ws>\workspace.json`, normalised, or `None`
/// when the file is missing or names no folder. The file holds a JSON object
/// whose `folder` is a `file:///` URI; only that field is read, so a change to
/// the rest of the file cannot break the scan.
fn folder_of_workspace(ws: &Path) -> Option<String> {
    let text = fs::read_to_string(ws.join("workspace.json")).ok()?;
    let after = text.split_once("\"folder\"")?.1;
    let uri = after.split_once("file:///")?.1;
    let value = uri.split('"').next()?;
    Some(normalize_folder(value))
}

/// A workspace folder reduced to a comparable key: a leading `file:///` scheme
/// dropped, `%XX` escapes decoded, backslashes turned into slashes, a trailing
/// slash removed, and case folded. The transcript store writes the folder as a
/// `file:///` URI (with `%3A` for the drive colon) while the registry writes a
/// `cwd` as a plain path, so both sides go through here before they are compared.
fn normalize_folder(raw: &str) -> String {
    let s = raw.strip_prefix("file:///").unwrap_or(raw);
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_nibble(bytes[i + 1]), hex_nibble(bytes[i + 2]))
        {
            out.push(char::from(hi * 16 + lo));
            i += 3;
            continue;
        }
        out.push(char::from(bytes[i]));
        i += 1;
    }
    out.replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

/// One hex digit of a `%XX` escape, or `None` when the byte is not hex.
fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

// ── the growth measurement ─────────────────────────────────────────────

/// The measured growth of a transcript between two samples, updating the
/// cache for the next call.
///
/// The first call only seeds a baseline: with nothing to compare against, the
/// honest answer is "not working", not a guess. A sample taken before
/// [`GROWTH_WINDOW`] has passed is ignored and the older baseline kept, so a
/// caller polling every two seconds still sees a real five-second window
/// rather than a string of empty comparisons.
fn growth(cache: &mut GrowthCache, path: &Path, size: u64, now: Instant) -> (bool, i64) {
    let prior = cache.get(path).copied();
    match prior {
        None => {
            cache.insert(path.to_path_buf(), (size, now));
            (false, 0)
        }
        Some((prev_size, prev_at)) => {
            if now.duration_since(prev_at) < GROWTH_WINDOW {
                return (false, 0);
            }
            let grew = size.cast_signed() - prev_size.cast_signed();
            cache.insert(path.to_path_buf(), (size, now));
            (grew > 0, grew)
        }
    }
}

/// [`growth`] against the process-global cache, sampled at the real clock.
fn growth_global(path: &Path, size: u64) -> (bool, i64) {
    let cache = GROWTH.get_or_init(|| Mutex::new(GrowthCache::new()));
    let Ok(mut guard) = cache.lock() else {
        // A poisoned lock means a previous sample panicked; report "not
        // working" rather than propagate, because the read must never fail.
        return (false, 0);
    };
    growth(&mut guard, path, size, Instant::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A temp directory removed on drop, named uniquely for this process.
    struct Tmp(PathBuf);
    impl Tmp {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir().join(format!("vitals-fleet-{tag}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&p);
            fs::create_dir_all(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn the_lane_counter_counts_only_lines_that_hold_a_lane() {
        let sample = "build:codai        HOLD   pid=1234 purpose=tsc\n\
                      land:codai         WAIT   seq=3\n\
                      commit:brivio      HOLD   pid=99\n\
                      build:machine      IDLE\n\
                      deploy:codai:x     HOLD\n";
        assert_eq!(count_held_lanes(sample), 3);
        assert_eq!(count_held_lanes(""), 0);
        assert_eq!(count_held_lanes("HOLD\n"), 0);
    }

    #[test]
    fn a_transcript_is_working_only_when_it_grew_across_the_window() {
        let mut cache = GrowthCache::new();
        let path = Path::new("C:/tmp/chat.jsonl");
        let t0 = Instant::now();
        // First call seeds a baseline; with nothing to compare, idle.
        assert_eq!(growth(&mut cache, path, 100, t0), (false, 0));
        // Too soon: still no verdict, and the older baseline is kept.
        assert_eq!(
            growth(&mut cache, path, 180, t0 + Duration::from_secs(1)),
            (false, 0)
        );
        // Window elapsed, and it grew.
        assert_eq!(
            growth(&mut cache, path, 250, t0 + Duration::from_secs(6)),
            (true, 150)
        );
        // Window elapsed, and it did not grow.
        assert_eq!(
            growth(&mut cache, path, 250, t0 + Duration::from_secs(12)),
            (false, 0)
        );
    }

    #[test]
    fn the_latch_distinguishes_armed_from_cleared() {
        let tmp = Tmp::new("latch");
        let at = iso_from_ms(1_700_000_000_000);
        write_latch(&tmp.0, true, "restart", &at).unwrap();
        let (armed, armed_at, reason) = read_latch(&tmp.0);
        assert!(armed, "a written arm is in force");
        assert_eq!(armed_at.as_deref(), Some(at.as_str()));
        assert_eq!(reason.as_deref(), Some("restart"));

        write_latch(&tmp.0, false, "resume", &at).unwrap();
        let (armed, _, reason) = read_latch(&tmp.0);
        assert!(!armed, "a cleared latch is not in force");
        assert_eq!(reason.as_deref(), Some("resume"));
    }

    #[test]
    fn a_missing_latch_reads_as_not_armed() {
        let tmp = Tmp::new("missing-latch");
        assert_eq!(read_latch(&tmp.0), (false, None, None));
    }

    #[test]
    fn the_broadcast_answer_reports_the_message_id_and_reach() {
        let line = "asked 01JABC to any (reachable: 7 live agents)";
        assert_eq!(parse_ask(line), (Some("01JABC".to_owned()), 7));
        assert_eq!(parse_ask("nothing here"), (None, 0));
        assert_eq!(
            parse_ask("asked 01JABC to any (queued)"),
            (Some("01JABC".to_owned()), 0)
        );
    }

    /// A record of the shape `stop` writes, so a file round trip is exercised.
    fn record(at: &str, reached: u32, before: u32) -> FleetStopRecord {
        FleetStopRecord {
            at: at.to_owned(),
            kind: FleetStopKind::Stop,
            scope: "repo".to_owned(),
            target: Some("codai".to_owned()),
            reason: "restart".to_owned(),
            reached: Some(reached),
            state: FleetStopState::Sent,
            active_before: Some(before),
            cloud_cost: None,
        }
    }

    #[test]
    fn the_history_reads_newest_first_and_honours_the_limit() {
        let tmp = Tmp::new("history-order");
        for at in [
            "2026-11-30T10:00:00Z",
            "2026-11-30T11:00:00Z",
            "2026-11-30T12:00:00Z",
        ] {
            append_history(&tmp.0, &record(at, 3, 5)).unwrap();
        }
        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].at, "2026-11-30T12:00:00Z", "newest first");
        assert_eq!(rows[2].at, "2026-11-30T10:00:00Z");
        // The count a press captured has to survive the file: reached out of
        // how many were measured working is the whole content of the row.
        assert_eq!((rows[0].reached, rows[0].active_before), (Some(3), Some(5)));
        assert_eq!(rows[0].target.as_deref(), Some("codai"));

        let capped = history_from(&tmp.0, 2);
        assert_eq!(capped.len(), 2, "the limit is a cap, not a hint");
        assert_eq!(capped[0].at, "2026-11-30T12:00:00Z");
    }

    #[test]
    fn a_history_line_an_older_build_wrote_is_skipped_and_not_fatal() {
        let tmp = Tmp::new("history-torn");
        append_history(&tmp.0, &record("2026-11-30T10:00:00Z", 1, 2)).unwrap();
        {
            use std::io::Write as _;
            let mut file = fs::OpenOptions::new()
                .append(true)
                .open(tmp.0.join("fleet-stop-history.jsonl"))
                .unwrap();
            writeln!(file, "{{\"half\": \"a line\"").unwrap();
        }
        append_history(&tmp.0, &record("2026-11-30T11:00:00Z", 2, 4)).unwrap();

        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 2, "one torn line, two whole stops");
        assert_eq!(rows[0].at, "2026-11-30T11:00:00Z");
        assert_eq!(rows[1].at, "2026-11-30T10:00:00Z");
    }

    #[test]
    fn a_stop_is_recorded_before_its_broadcast_and_completed_after_it() {
        let tmp = Tmp::new("history-sending");
        // What `stop` appends before it broadcasts: no reach yet, because the
        // message is still on its way to a fleet that takes seconds to tell.
        let mut row = record("2026-12-01T09:00:00Z", 0, 4);
        row.reached = None;
        row.state = FleetStopState::Sending;
        append_history(&tmp.0, &row).unwrap();
        assert_eq!(history_from(&tmp.0, 1)[0].state, FleetStopState::Sending);
        assert_eq!(history_from(&tmp.0, 1)[0].reached, None);

        complete_history(
            &tmp.0,
            "2026-12-01T09:00:00Z",
            9,
            FleetStopState::Sent,
            Some(CloudCost {
                min_usd_per_hour: 1.554,
                max_usd_per_hour: 1.554,
            }),
        )
        .unwrap();
        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 1, "completing a row does not add one");
        assert_eq!(rows[0].reached, Some(9));
        assert_eq!(rows[0].state, FleetStopState::Sent);
        assert_eq!(
            rows[0].cloud_cost,
            Some(CloudCost {
                min_usd_per_hour: 1.554,
                max_usd_per_hour: 1.554,
            }),
            "what the stop saved belongs on the row, not only in the toast"
        );
        assert_eq!(
            rows[0].at, "2026-12-01T09:00:00Z",
            "the row keeps its place"
        );
    }

    #[test]
    fn completing_a_row_leaves_one_that_already_answered_alone() {
        // Two rows share an `at`. The completion must take the one still
        // sending, never the finished one: a recorded reach that changes under
        // a reader is worse than a row that stays in flight.
        let tmp = Tmp::new("history-complete-guard");
        let mut sending = record("2026-12-01T09:00:00Z", 0, 4);
        sending.reached = None;
        sending.state = FleetStopState::Sending;
        append_history(&tmp.0, &sending).unwrap();
        append_history(&tmp.0, &record("2026-12-01T09:00:00Z", 1, 4)).unwrap();

        complete_history(
            &tmp.0,
            "2026-12-01T09:00:00Z",
            9,
            FleetStopState::Sent,
            None,
        )
        .unwrap();
        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].reached, Some(9), "the sending row was completed");
        assert_eq!(rows[0].reached, Some(1), "the finished row was left alone");
    }

    #[test]
    fn a_torn_line_survives_a_completion_byte_for_byte() {
        let tmp = Tmp::new("history-complete-torn");
        let finished = "{\"at\":\"2026-12-01T08:00:00Z\",\"kind\":\"stop\",\"scope\":\"all\",\"target\":null,\"reason\":\"r\",\"reached\":2,\"state\":\"sent\"}";
        let torn = "{\"half\": \"a line\"";
        let mut sending = record("2026-12-01T09:00:00Z", 0, 4);
        sending.reached = None;
        sending.state = FleetStopState::Sending;
        let sending_line = serde_json::to_string(&sending).unwrap();
        fs::write(
            tmp.0.join("fleet-stop-history.jsonl"),
            format!("{finished}\n{torn}\n{sending_line}\n"),
        )
        .unwrap();

        complete_history(
            &tmp.0,
            "2026-12-01T09:00:00Z",
            5,
            FleetStopState::Sent,
            None,
        )
        .unwrap();
        let text = fs::read_to_string(tmp.0.join("fleet-stop-history.jsonl")).unwrap();
        assert!(
            text.contains(finished),
            "the whole row before it is untouched"
        );
        assert!(
            text.contains(torn),
            "the torn line is left exactly as it was"
        );
        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 2, "two whole rows, the torn line skipped");
        assert_eq!(
            rows[0].reached,
            Some(5),
            "the newest row is the completed one"
        );
    }

    #[test]
    fn completing_a_row_that_is_gone_is_not_an_error() {
        // The stop already happened; the history records it rather than
        // governing it, so a row nobody can find is not a failure.
        let tmp = Tmp::new("history-complete-missing");
        complete_history(
            &tmp.0,
            "2026-12-01T09:00:00Z",
            9,
            FleetStopState::Sent,
            None,
        )
        .unwrap();
        append_history(&tmp.0, &record("2026-11-30T10:00:00Z", 1, 2)).unwrap();
        complete_history(
            &tmp.0,
            "2026-12-01T09:00:00Z",
            9,
            FleetStopState::Sent,
            None,
        )
        .unwrap();
        assert_eq!(
            history_from(&tmp.0, 10)[0].reached,
            Some(1),
            "a row that does not match is not touched"
        );
    }

    #[test]
    fn no_history_file_reads_as_no_stops() {
        let tmp = Tmp::new("history-missing");
        assert!(history_from(&tmp.0, 10).is_empty());
    }

    #[test]
    fn a_row_an_older_build_wrote_reads_as_a_stop() {
        let tmp = Tmp::new("history-legacy");
        // One line exactly as the first release wrote it: no `kind` field at all. The reader must
        // treat it as a stop rather than dropping the row, because a history that silently loses
        // the stops it was built for is worse than a missing label.
        let legacy = "{\"at\":\"2026-11-30T10:00:00Z\",\"scope\":\"all\",\"target\":null,\"reason\":\"restart\",\"reached\":2,\"activeBefore\":3}\n";
        fs::write(tmp.0.join("fleet-stop-history.jsonl"), legacy).unwrap();
        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 1);
        assert_eq!(
            rows[0].kind,
            FleetStopKind::Stop,
            "an absent kind is a stop"
        );
        assert_eq!((rows[0].reached, rows[0].active_before), (Some(2), Some(3)));
    }

    #[test]
    fn a_count_that_cannot_be_measured_is_absent_and_never_zero() {
        // The live press ran on a cold window and recorded "reached 6 of 0": a
        // window with one sample cannot tell a quiet machine from an unmeasured
        // one, so the count must be absent rather than a confident zero.
        assert_eq!(count_or_unknown(false, 0), None);
        assert_eq!(count_or_unknown(false, 7), None);
        assert_eq!(
            count_or_unknown(true, 0),
            Some(0),
            "a measured zero is a zero"
        );
        assert_eq!(count_or_unknown(true, 7), Some(7));
    }

    #[test]
    fn a_row_without_a_count_reads_as_unknown() {
        let tmp = Tmp::new("history-no-count");
        let row = "{\"at\":\"2026-11-30T10:00:00Z\",\"kind\":\"stop\",\"scope\":\"all\",\"target\":null,\"reason\":\"r\",\"reached\":2}\n";
        fs::write(tmp.0.join("fleet-stop-history.jsonl"), row).unwrap();
        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 1, "a row with no count is still a row");
        assert_eq!(rows[0].active_before, None);
    }

    #[test]
    fn a_resume_is_recorded_beside_the_stop_it_answers() {
        let tmp = Tmp::new("history-resume");
        append_history(&tmp.0, &record("2026-11-30T10:00:00Z", 3, 5)).unwrap();
        let mut resume = record("2026-11-30T10:05:00Z", 0, 1);
        resume.kind = FleetStopKind::Resume;
        resume.scope = "all".to_owned();
        resume.target = None;
        append_history(&tmp.0, &resume).unwrap();

        let rows = history_from(&tmp.0, 10);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].kind, FleetStopKind::Resume, "the resume is newest");
        assert_eq!(rows[0].scope, "all");
        assert!(rows[0].target.is_none());
        assert_eq!(
            rows[1].kind,
            FleetStopKind::Stop,
            "the stop it answers is still there"
        );
    }
}

#[cfg(test)]
mod folder_tests {
    use super::normalize_folder;

    #[test]
    fn a_store_uri_and_a_registry_cwd_normalise_to_the_same_key() {
        let from_store = normalize_folder("file:///e%3A/gh/vitals");
        let from_registry = normalize_folder("E:\\gh\\vitals\\");
        assert_eq!(from_store, "e:/gh/vitals");
        assert_eq!(from_store, from_registry);
    }

    #[test]
    fn case_and_a_trailing_slash_do_not_split_one_workspace_into_two() {
        assert_eq!(normalize_folder("C:/Users/X/Repo"), "c:/users/x/repo");
        assert_eq!(normalize_folder("c:/users/x/repo/"), "c:/users/x/repo");
    }
}
