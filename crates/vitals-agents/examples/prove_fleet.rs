//! Live proof for the fleet-stop detection: sample the real transcript store twice and show
//! that only the chats whose transcript GREW are reported as working. This is the one signal
//! that separates "a chat is working" from "every open window flushed its transcript", which
//! mtime alone cannot tell apart (see `active_chats`).
//!
//! Run: `cargo run -p vitals-agents --example prove_fleet`

use std::thread::sleep;
use std::time::Duration;

fn main() {
    let first = vitals_agents::fleet::active_chats();
    println!("sample 1: {} chat(s) in the transcript stores", first.len());

    // The growth rule needs a baseline older than the sampling window to decide anything.
    sleep(Duration::from_secs(20));

    let second = vitals_agents::fleet::active_chats();
    let working = second.iter().filter(|c| c.working).count();
    println!(
        "sample 2: {} chat(s), {} measured as working (transcript grew)",
        second.len(),
        working
    );
    for c in second.iter().filter(|c| c.working).take(12) {
        println!(
            "  working: {} [{}] repo={:?} grew={}B idle={}s",
            c.id, c.client, c.repo, c.grew_bytes, c.idle_seconds
        );
    }
    let idle = second.iter().filter(|c| !c.working).count();
    println!("  {idle} chat(s) reported idle (no measured growth in this window)");
}
