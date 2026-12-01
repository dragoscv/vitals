//! `vitals fleet` — read the recorded fleet-stop history.
//!
//! The desktop app and the LAN API can already show the history; the CLI
//! could not, so a script had no way to ask "when was the fleet stopped, why,
//! and did it take". This reads the same file through the same function the
//! app does (`vitals_agents::fleet::history`), so the CLI can never disagree
//! with the window about what was recorded.
//!
//! No source is used: the history is a file on this machine, present whether
//! or not the app is running, so the command answers before the CLI would
//! otherwise discover (and announce) a source.
//!
//! A count is never invented. A stop whose broadcast is still being delivered
//! (`sending`), one that failed (`failed`), a reached count that was never
//! measured, and a "before" total that could not be measured all print that
//! fact rather than a zero — the same rule `render` applies to a
//! missing GPU reading.

use anyhow::Result;
use clap::{Args, Subcommand};

use crate::render;

/// Rows shown when `--limit` is not given.
const DEFAULT_LIMIT: usize = 10;
/// Most rows a single call will ever read, so a silly `--limit` cannot make
/// the CLI walk an unbounded file.
const MAX_LIMIT: usize = 1000;

/// Read the fleet-stop history.
#[derive(Args, Debug)]
pub struct Fleet {
    /// The verb to run.
    #[command(subcommand)]
    pub command: FleetCommand,
}

#[derive(Subcommand, Debug)]
pub enum FleetCommand {
    /// Show every recorded fleet stop, newest first.
    ///
    /// Each line names the time, whether the fleet was stopped or allowed to
    /// start again, the scope and the repository or chat it named, the reason
    /// and how far the broadcast reached. A stop that is still being delivered
    /// prints `sending`, one whose broadcast failed prints `failed`, and a
    /// count that was never measured prints `unknown` or `not measured` —
    /// never a zero standing in for a number nobody has.
    History {
        /// How many rows to show, newest first. Defaults to 10 and is clamped
        /// to 1..=1000, so a silly value is harmless.
        #[arg(short, long, value_name = "N")]
        limit: Option<usize>,
    },
}

/// # Errors
/// The history could not be serialised as JSON.
pub fn run(args: &Fleet, json: bool) -> Result<()> {
    match &args.command {
        FleetCommand::History { limit } => history(*limit, json),
    }
}

fn history(limit: Option<usize>, json: bool) -> Result<()> {
    let rows = vitals_agents::fleet::history(clamp_limit(limit));
    if json {
        println!("{}", serde_json::to_string_pretty(&rows)?);
        return Ok(());
    }
    if rows.is_empty() {
        println!("nothing stopped yet");
        return Ok(());
    }
    println!("{}", render::fleet_history(&rows));
    Ok(())
}

/// The row count a request asks for, clamped so neither an absent value nor a
/// silly one can surprise the caller: the default is ten, and an explicit
/// value is held to `1..=MAX_LIMIT`.
fn clamp_limit(limit: Option<usize>) -> usize {
    limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_absent_limit_is_the_default_and_a_silly_one_is_clamped() {
        assert_eq!(clamp_limit(None), DEFAULT_LIMIT);
        assert_eq!(clamp_limit(Some(0)), 1);
        assert_eq!(clamp_limit(Some(5)), 5);
        assert_eq!(clamp_limit(Some(usize::MAX)), MAX_LIMIT);
    }
}
