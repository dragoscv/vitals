//! The Vitals elevated helper.
//!
//! Runs as a Windows service under SYSTEM and performs the operations the
//! unprivileged UI cannot: starting the ETW kernel trace session, writing
//! firewall rules, changing power plans, and acting on protected processes.
//!
//! ## Why a service rather than elevating the app
//!
//! Running the whole UI as administrator would mean a webview — the largest
//! attack surface in the product — executes with full privilege. Isolating
//! the privileged surface into a small binary with an enumerable command set
//! (see [`vitals_ipc::Command`]) means the code running as SYSTEM is a few
//! hundred lines that can be read in one sitting.
//!
//! The service is **optional**. Everything it enables degrades gracefully
//! when it is absent, reported through the capability model rather than
//! discovered by failure.
//!
//! ## What this binary is today
//!
//! The **service host and its command pipe**, and nothing else yet. It is not
//! registered with the Service Control Manager, does not install itself and
//! does not elevate: run it and it prints one line, binds
//! `\\.\pipe\vitals-helper` and answers the protocol in
//! [`vitals_helper::protocol`]. Every command but `ping` is validated and then
//! refused as not yet implemented — the dispatcher has no arms that touch the
//! machine.
//!
//! ## Why a fan write is not in this slice
//!
//! [ADR 0054](../../../docs/adr/0054-fan-control-write-path.md) makes the
//! privileged write the *last* of four prerequisites, after the decision
//! layer, a Super-I/O PWM writer validated on the real board, a restore path
//! and an honest capability. The **first** prerequisite is this host:
//! "the helper's service host and pipe server (`apps/helper`), with a DACL
//! that grants the invoking user alone, and a dispatcher for the handful of
//! commands it accepts. Until it exists, `SetFanDuty` has nowhere to arrive."
//!
//! So this slice builds the arrival point and nothing that could reach the
//! hardware: no Super-I/O port is opened, no register is written, no
//! `DeviceIoControl` is issued and no service is installed. A write is a
//! later, separate step that needs the owner at the machine, because on his
//! board the header named `System 4 Pump` drives the processor's pump and a
//! wrong value there is not a noisy fan but a machine that throttles.

use anyhow::Result;
// Windows-only: the import is used solely by the `#[cfg(windows)]` main, so on
// the Linux clippy leg it is an unused import and `-D warnings` fails the job.
#[cfg(windows)]
use vitals_helper::pipe;

fn init_tracing() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("VITALS_LOG")
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();
}

#[cfg(windows)]
fn main() -> Result<()> {
    init_tracing();
    tracing::info!(
        model_version = vitals_core::MODEL_VERSION,
        "vitals helper starting"
    );
    println!(
        "vitals-helper {}: service host (NOT installed as a service), listening on {}",
        env!("CARGO_PKG_VERSION"),
        pipe::pipe_path()
    );
    pipe::serve()
}

#[cfg(not(windows))]
fn main() -> Result<()> {
    init_tracing();
    anyhow::bail!("the helper service is currently Windows-only");
}
