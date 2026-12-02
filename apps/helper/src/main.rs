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
//! The **service host, its command pipe and the fan arm**, and it installs
//! itself: `vitals-helper install [--user-sid <SID>]` registers a `LocalSystem`
//! service and records the SID the pipe is narrowed to; `uninstall` removes
//! both. `serve` runs it in a console for development.
//!
//! ## The fan write (ADR 0054)
//!
//! A `SetFanDuty` command arrives on the pipe, the library validates it, and
//! `fan::act` carries it out through the **shared** Super-I/O writer in
//! `vitals-sensors` — one planner, one register table, so the helper and the
//! sensor binary cannot drift. Every write is journalled and undone on service
//! stop, on the next start (recovering a crash) and on uninstall.
//!
//! A pipe write cannot lower a header and cannot know it is a pump: the command
//! carries a name and a percentage, so every write is treated as a fan at the
//! 20 % floor and a lowering is refused. Raising is always allowed, which is
//! what a calibration needs. On the board this was written for the header named
//! `System 4 Pump` drives the processor's pump, and a wrong value there is not
//! a noisy fan but a machine that throttles.

use anyhow::Result;

#[cfg(windows)]
mod fan;
#[cfg(windows)]
mod install;
#[cfg(windows)]
mod service;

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
    std::process::exit(run(&std::env::args().skip(1).collect::<Vec<_>>()));
}

#[cfg(windows)]
fn run(args: &[String]) -> i32 {
    use vitals_helper::pipe;

    const USAGE: &str =
        "usage: vitals-helper <service|serve|install [--user-sid <S-1-5-...>]|uninstall|version>";
    match args.first().map(String::as_str) {
        Some("version" | "--version" | "-V") => {
            println!("vitals-helper {}", env!("CARGO_PKG_VERSION"));
            0
        }
        Some("service") if args.len() == 1 => {
            init_tracing();
            tracing::info!(
                model_version = vitals_core::MODEL_VERSION,
                "vitals helper starting"
            );
            match service::run_dispatcher() {
                Ok(()) => 0,
                Err(e) => {
                    eprintln!("vitals-helper: {e}");
                    1
                }
            }
        }
        Some("serve") if args.len() == 1 => {
            init_tracing();
            println!(
                "vitals-helper {}: serving on {}",
                env!("CARGO_PKG_VERSION"),
                pipe::pipe_path()
            );
            match pipe::serve(fan::act) {
                Ok(()) => 0,
                Err(e) => {
                    eprintln!("vitals-helper: {e}");
                    1
                }
            }
        }
        Some("install") => {
            let sid = match &args[1..] {
                [] => None,
                [flag, sid] if flag == "--user-sid" => Some(sid.as_str()),
                _ => {
                    eprintln!("{USAGE}");
                    return 2;
                }
            };
            match install::install(sid) {
                Ok(()) => 0,
                Err(e) => {
                    eprintln!("vitals-helper: {e}");
                    1
                }
            }
        }
        Some("uninstall") if args.len() == 1 => match install::uninstall() {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("vitals-helper: {e}");
                1
            }
        },
        _ => {
            eprintln!("{USAGE}");
            2
        }
    }
}

#[cfg(not(windows))]
fn main() -> Result<()> {
    init_tracing();
    anyhow::bail!("the helper service is currently Windows-only");
}
