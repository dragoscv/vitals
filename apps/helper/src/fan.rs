//! The privileged fan arm of the helper's dispatcher (ADR 0054).
//!
//! The command pipe carries `SetFanDuty`; this module turns it into the exact
//! register write the shared planner approves and records how to undo it, so a
//! crash cannot leave a header under manual control. The library that carries
//! the pipe contract holds no driver code; this binary does.
//!
//! # Why a pipe write cannot lower, and cannot know a pump
//!
//! `SetFanDuty` carries a header name and a percentage, not whether the header
//! drives a pump. So every pipe write is treated as a fan: the 20 % floor, and
//! a lowering is always refused — a duty the pipe lowered onto the processor's
//! pump would be the one mistake this whole design exists to prevent. Raising
//! is always allowed, which is exactly what a calibration needs.

use std::io::Write as _;
use std::path::PathBuf;

use vitals_helper::protocol::Validated;
use vitals_ipc::protocol::ErrorKind;
use vitals_ipc::{Command, CommandResult};
use vitals_sensors::fan_plan::{FanPlanner, PWM_DUTY_MASK};
use vitals_sensors::superio::{FanRestore, SuperIo};

/// The inbound [`vitals_helper::protocol::Actor`]: carries out `SetFanDuty`;
/// every other command is left to the library's dispatcher.
pub fn act(validated: &Validated) -> Option<CommandResult> {
    match validated.command() {
        Command::SetFanDuty { sensor_id, percent } => Some(set_fan_duty(sensor_id, *percent)),
        _ => None,
    }
}

fn refused(message: impl Into<String>) -> CommandResult {
    CommandResult::Error {
        message: message.into(),
        kind: ErrorKind::Refused,
    }
}

fn set_fan_duty(header: &str, percent: u32) -> CommandResult {
    // `validate` already capped the percentage at 100, so this cannot truncate.
    let percent = u8::try_from(percent).unwrap_or(u8::MAX);
    let io = match SuperIo::open() {
        Ok(Some(io)) => io,
        Ok(None) => return refused("no supported Super-I/O chip"),
        Err(e) => return refused(format!("open Super-I/O: {e}")),
    };
    let planner = match FanPlanner::new(io.name()) {
        Ok(planner) => planner,
        Err(e) => return refused(e.to_string()),
    };
    let plan = match planner.plan(header, percent) {
        Ok(plan) => plan,
        Err(e) => return refused(e.to_string()),
    };
    let before = match io.read_pwm(&plan) {
        Ok(value) => value,
        Err(e) => return refused(format!("read {header}: {e}")),
    };
    if plan.value < (before & PWM_DUTY_MASK) {
        return refused(format!(
            "refusing to lower {header} to {percent}% (currently {before:#04x}): the pipe \
             cannot say whether the header is a pump"
        ));
    }
    let restore = match io.write_duty(&plan) {
        Ok(restore) => restore,
        Err(e) => return refused(format!("write {header}: {e}")),
    };
    if let Err(e) = journal_push(&restore) {
        // The write happened; the journal did not record it. Undo it now rather
        // than leave a manual duty nothing remembers to restore.
        let _ = io.restore_duty(&restore);
        return refused(format!("journal {header}: {e}"));
    }
    tracing::info!(header, percent, "fan duty set");
    CommandResult::Ok
}

/// Restores every header a previous run left armed, then clears the journal.
///
/// Called at service start (recovering a crash or a hard stop) and before
/// uninstall. Each entry is best-effort: one failure does not stop the rest,
/// and the file is only removed once every entry has been applied.
pub fn restore_all() {
    let Some(path) = journal_path() else {
        return;
    };
    let Ok(text) = std::fs::read_to_string(&path) else {
        return;
    };
    let io = match SuperIo::open() {
        Ok(Some(io)) => io,
        Ok(None) => {
            tracing::warn!("fan restore: no supported Super-I/O chip; journal kept");
            return;
        }
        Err(e) => {
            tracing::warn!("fan restore: {e}; journal kept");
            return;
        }
    };
    let mut all_ok = true;
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        match serde_json::from_str::<FanRestore>(line) {
            Ok(entry) => {
                if let Err(e) = io.restore_duty(&entry) {
                    tracing::warn!(header = %entry.header, "fan restore failed: {e}");
                    all_ok = false;
                }
            }
            Err(e) => {
                tracing::warn!("fan restore: unreadable journal line: {e}");
                all_ok = false;
            }
        }
    }
    if all_ok {
        let _ = std::fs::remove_file(&path);
    }
}

/// The journal's path, in the admin-only install directory, creating the
/// directory if it is missing.
fn journal_path() -> Option<PathBuf> {
    let dir = vitals_helper::install_dir()?;
    let _ = std::fs::create_dir_all(&dir);
    Some(dir.join("fan-restore.jsonl"))
}

fn journal_push(entry: &FanRestore) -> Result<(), String> {
    let path = journal_path().ok_or("no install directory")?;
    let line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{line}").map_err(|e| e.to_string())
}
