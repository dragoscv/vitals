//! Sends the fleet stop to the other machines, against this machine's real
//! configuration (S28).
//!
//! The unit tests prove the pieces with a stubbed command; this proves the path
//! a press takes: read the configured machines, print the exact command each one
//! will receive, send it, then read the remote latch back and clear it again so
//! the run leaves nothing armed behind.
//!
//! Configure the machines first, under agentq's coordination directory:
//!
//! ```text
//! %USERPROFILE%\.codai\coord\remote-machines.json
//! [ { "host": "dragos-vivobook", "label": "Vivobook" } ]
//! ```
//!
//! ```text
//! cargo run -p vitals-agents --example press_remote
//! ```

use std::time::Duration;

use vitals_agents::actions::run_program;
use vitals_agents::machines::{SSH_TIMEOUT, arm_all, arm_arguments, encoded_command, list};

/// How long a read-back may take: one ssh round trip.
const READ_TIMEOUT: Duration = Duration::from_secs(20);

fn main() {
    let machines = list();
    println!("--- configured machines: {}", machines.len());
    if machines.is_empty() {
        println!("none: a stop reaches only this machine until the file above exists");
        return;
    }

    for machine in &machines {
        let argv = arm_arguments(machine);
        println!(
            "--- {} ({}) will receive:\n    ssh {}",
            machine.label(),
            machine.host,
            argv.join(" ")
        );
    }

    println!("--- arming");
    for outcome in arm_all() {
        match (&outcome.ok, &outcome.why) {
            (true, _) => println!("ok       {} ({})", outcome.label, outcome.host),
            (false, Some(why)) => println!("FAILED   {} ({}) - {why}", outcome.label, outcome.host),
            (false, None) => println!("FAILED   {} ({})", outcome.label, outcome.host),
        }
    }

    // The latch is a file over there, so what was actually armed is a file to
    // read back - not a message that the command exited 0.
    for machine in &machines {
        let read = vec![
            "-o".to_owned(),
            "BatchMode=yes".to_owned(),
            machine.host.clone(),
            "pwsh".to_owned(),
            "-NoProfile".to_owned(),
            "-EncodedCommand".to_owned(),
            encoded_command(
                "Get-Content (Join-Path $env:USERPROFILE '.codai/coord/fleet-stop.json') -Raw",
            ),
        ];
        let armed = match run_program("ssh", &read, READ_TIMEOUT) {
            Ok(outcome) => outcome.output.trim().to_owned(),
            Err(e) => format!("could not read the latch: {e}"),
        };
        println!("--- latch on {}: {armed}", machine.label());
    }

    println!("--- clearing again, so this run leaves nothing armed");
    for machine in &machines {
        let clear = vec![
            "-o".to_owned(),
            "BatchMode=yes".to_owned(),
            machine.host.clone(),
            "pwsh".to_owned(),
            "-NoProfile".to_owned(),
            "-EncodedCommand".to_owned(),
            encoded_command(
                "& (Join-Path $env:USERPROFILE '.copilot/hooks/fleet-stop.ps1') -Clear",
            ),
        ];
        let said = match run_program("ssh", &clear, SSH_TIMEOUT) {
            Ok(outcome) if outcome.ok => "cleared".to_owned(),
            Ok(outcome) => format!("clear failed: {}", outcome.output.trim()),
            Err(e) => format!("clear failed: {e}"),
        };
        println!("--- {}: {said}", machine.label());
    }
}
