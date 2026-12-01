//! Presses the fleet stop the way the button does, against this machine.
//!
//! The unit tests prove the pieces; this proves the path the button takes: arm the latch, broadcast,
//! record the stop, then clear and record the resume, and read the history back. It is the same three
//! calls `fleet_stop` / `fleet_stop_clear` make, minus the IPC hop, so a defect in the wiring between
//! them shows up here.
//!
//! The target is a chat id that cannot exist, so the broadcast reaches nobody on purpose, and the
//! latch is cleared again in the same run: the fleet-wide window is about a second.
//!
//! ```text
//! cargo run -p vitals-agents --example press_fleet
//! ```

use vitals_agents::fleet;

/// A count the app could not measure prints as unknown, never as 0.
fn shown(count: Option<u32>) -> String {
    count.map_or_else(|| "unknown".to_owned(), |n| n.to_string())
}

fn main() {
    let target = "00000000-0000-0000-0000-000000000000";

    println!("--- before");
    match fleet::status() {
        Some(s) => println!(
            "armed={} lanes={} working={}",
            s.armed,
            s.lanes_held,
            shown(s.active_chats)
        ),
        None => println!("no agentq state on this machine"),
    }

    let result = fleet::stop("chat", Some(target), "live press from the prover", false);
    println!("--- stop");
    println!(
        "armed={} reached={} scope={} cloud_stopped={} message={}",
        result.armed,
        result.reached,
        result.scope,
        result.cloud_stopped,
        result.message_id.as_deref().unwrap_or("(none)")
    );

    let cleared = fleet::clear("live press finished");
    println!("--- clear");
    println!("cleared={cleared}");

    println!("--- history (newest first)");
    for row in fleet::history(5) {
        println!(
            "{}  {:?} {:?}  scope={} target={} reached={} of {}  reason={}",
            row.at,
            row.kind,
            row.state,
            row.scope,
            row.target.as_deref().unwrap_or("-"),
            shown(row.reached),
            shown(row.active_before),
            row.reason
        );
    }

    println!("--- after");
    match fleet::status() {
        Some(s) => println!(
            "armed={} lanes={} working={}",
            s.armed,
            s.lanes_held,
            shown(s.active_chats)
        ),
        None => println!("no agentq state on this machine"),
    }
}
