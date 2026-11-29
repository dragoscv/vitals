//! `vitals serve` — the LAN server without the desktop.
//!
//! For a headless box, a server, or a machine where the tray app is not
//! wanted. Same crate, same routes, same token rules as the desktop's
//! Remote access; the only differences are that the token comes from the
//! command line (or is generated and printed once) and there is no mobile
//! page to serve. The desktop embeds its webview's files and hands them to
//! the same router; this binary holds none, so `/mobile.html` is a `404`
//! here. A phone therefore pairs with an **address and a token** (the app
//! asks for both, and it is what a headless server has), and the printed
//! notes say so instead of advertising a page that does not exist.

use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use vitals_core::alerts::Alert;
use vitals_server::state::ServerLock;
use vitals_server::{ApiState, FrameSource, PairingDesk, Scope, Token, TokenSet};

use crate::exit;
use crate::source::Direct;

/// What the caller asked for.
#[derive(Debug, Clone)]
pub struct Options {
    pub port: u16,
    /// `None` generates one.
    pub token: Option<String>,
    /// Asked to grant `control` scope. Refused in [`run`] before anything is
    /// bound: a headless server has no way to confirm ending a critical
    /// process, so it cannot honestly offer the ability. Kept as a field so
    /// the flag is still parsed and its refusal is explicit.
    pub control: bool,
    /// Publish to this MQTT broker. `None` leaves MQTT off entirely.
    pub mqtt: Option<String>,
    /// Seconds between MQTT publishes; the crate's default when `None`.
    pub mqtt_interval: Option<u64>,
    /// Print a machine-readable description of the running server on stdout
    /// (port, scope, token, LAN address, pairing code) instead of leaving a
    /// script to scrape the human notes off stderr.
    pub json: bool,
}

/// The one-line JSON object `vitals serve --json` prints once it is listening.
///
/// `token` is included on purpose: a script that let the server generate one
/// has no other way to learn it, and stdout is the channel the caller chose
/// rather than a log file — the same reason the human path prints it to
/// stderr and never `tracing`.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ServeInfo {
    port: u16,
    scope: &'static str,
    token: String,
    generated: bool,
    /// The base URL a paired device talks to, when a LAN interface was
    /// found. Deliberately not a pairing URL: the URL the desktop's QR
    /// encodes points at its `mobile.html`, and this server has no web app,
    /// so a script given that string fetched a `404` and read it as failure.
    address: Option<String>,
    pairing_code: String,
}

/// Builds the token set, and returns the secret beside it: the set keeps only
/// a hash, so this is the one place the caller can still read it to print.
/// The second value is `Some` only when the secret was generated.
#[must_use]
pub fn tokens(options: &Options) -> (TokenSet, String, Option<String>) {
    let generated = options
        .token
        .is_none()
        .then(vitals_server::auth::generate_secret);
    let secret = options
        .token
        .clone()
        .or_else(|| generated.clone())
        .unwrap_or_default();
    let set = TokenSet {
        tokens: vec![Token::new(&secret, scope(), "vitals serve", unix_now())],
    };
    (set, secret, generated)
}

/// The scope both the token and the TV pairing code grant.
///
/// Always read: `--control` is refused in [`run`] before this is reached, so
/// a token this server mints can never be a remote kill switch — which is
/// exactly what a token sitting in a shell history would be.
const fn scope() -> Scope {
    Scope::Read
}

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

/// The connectivity probe, for `/api/v1/connectivity`.
///
/// The CLI samples this machine directly, so it probes it directly too; a
/// platform without an ICMP backend answers `unknown` rather than inventing a
/// healthy verdict.
fn probe_connectivity() -> vitals_core::connectivity::ConnectivityReport {
    #[cfg(windows)]
    {
        vitals_win::connectivity::run()
    }
    #[cfg(not(windows))]
    {
        vitals_core::connectivity::ConnectivityReport::from_parts(None, Vec::new(), None)
    }
}

/// The machine's host name, for the MQTT node id and the Home Assistant device
/// name. The environment variable is the cheap path on both Windows
/// (`COMPUTERNAME`) and Unix (`HOSTNAME`); a machine with neither falls back
/// to a stable placeholder rather than an empty slug.
pub(crate) fn machine_host() -> String {
    for key in ["COMPUTERNAME", "HOSTNAME"] {
        let Ok(value) = std::env::var(key) else {
            continue;
        };
        if !value.trim().is_empty() {
            return value.trim().to_owned();
        }
    }
    "machine".to_owned()
}

/// Runs until Ctrl-C.
///
/// # Errors
/// No sampler on this platform, or the port could not be bound.
pub fn run(options: &Options) -> Result<()> {
    // A headless server cannot act on a process: it has no window a person
    // can confirm in, and the controller below is deliberately `NoControl`.
    // Accepting `--control` and scoping a token to it promised an ability the
    // server does not have (every control request answered 501), so refuse
    // outright rather than mint a read-only token under a control label.
    // Exit code 4 — a control action was refused.
    if options.control {
        return Err(exit::control_refused(anyhow::anyhow!(
            "serve --control is refused: a headless server cannot act on processes. \
             Pair the phone with the desktop app to end, freeze or re-prioritise one."
        )));
    }

    // Fail before binding a port if this platform cannot sample at all. The
    // real sampler is built on its own thread below: `SystemSampler` holds a
    // PDH query with raw pointers and is not `Send`.
    Direct::new()?;
    let (token_set, secret, generated) = tokens(options);

    let frames = FrameSource::new();
    let alerts: Arc<ServerLock<Vec<Alert>>> = Arc::new(ServerLock::new(Vec::new()));
    // A no-op persist: the headless server keeps no token file (its own
    // token comes from the command line), so a TV paired here is forgotten
    // on exit, exactly like the generated token.
    let desk = Arc::new(PairingDesk::new(Arc::new(|_| {})));
    let code = desk.create(scope());

    let state = ApiState {
        frames: frames.clone(),
        tokens: Arc::new(ServerLock::new(token_set)),
        // Control is deliberately not wired: the CLI has no UI to confirm
        // ending a critical process, and a headless controller answering a
        // LAN request is exactly the surface the desktop keeps behind a
        // Settings toggle. `--control` is refused in `run`, so a token this
        // server mints is read-only and can never reach a controller at all.
        controller: Arc::new(vitals_server::control::NoControl),
        assets: None,
        host: Arc::new(host_info),
        alerts: {
            let alerts = Arc::clone(&alerts);
            Arc::new(move || alerts.read().clone())
        },
        // The headless server keeps no store and reads no sensors; both
        // answer with an empty list, which clients render as "not recorded".
        history: Arc::new(|_| Vec::new()),
        sensors: Arc::new(Vec::new),
        connectivity: Arc::new(probe_connectivity),
        version: env!("CARGO_PKG_VERSION").to_owned(),
        loopback_scope: None,
        pairing: Some(desk),
        agents: None,
    };

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .context("starting the async runtime")?;

    // MQTT, if a broker was named on the command line. Built before the block
    // so a bad address fails fast, and spawned inside it because the publisher
    // owns a Tokio task.
    let mqtt_config = options
        .mqtt
        .clone()
        .map(|url| vitals_server::mqtt::config_from_args(url, options.mqtt_interval));
    let mqtt_state = state.clone();
    let host = machine_host();

    runtime.block_on(async move {
        let handle = vitals_server::serve(state, options.port)
            .await
            .with_context(|| format!("binding 0.0.0.0:{}", options.port))?;
        let port = handle.addr.port();

        announce(port, generated.as_deref());
        if options.json {
            let info = ServeInfo {
                port,
                scope: "read",
                token: secret.clone(),
                generated: generated.is_some(),
                address: vitals_server::interfaces()
                    .first()
                    .map(|iface| format!("http://{}:{port}", iface.address)),
                pairing_code: code.code.clone(),
            };
            println!("{}", serde_json::to_string(&info)?);
        }
        // stderr, like the token above, never `tracing`: a code is a
        // credential for five minutes and must not reach a log file.
        eprintln!(
            "TV pairing code (valid 5 minutes, single use): {} {}",
            &code.code[..3],
            &code.code[3..]
        );

        std::thread::spawn(move || sample_forever(&frames, &alerts));

        // Held for the life of the process: dropping the handle stops the
        // publisher, so it must not be dropped here.
        let _mqtt = match mqtt_config {
            Some(config) => match vitals_server::mqtt::spawn(config, mqtt_state, &host) {
                Ok(handle) => handle,
                Err(error) => {
                    eprintln!("MQTT: the broker address was refused: {error}");
                    None
                }
            },
            None => None,
        };

        tokio::signal::ctrl_c()
            .await
            .context("waiting for Ctrl-C")?;
        eprintln!("stopping");
        let mut handle = handle;
        handle.stop();
        Ok(())
    })
}

/// The sampling thread. Constructs the sampler here because it cannot be
/// moved in, then publishes one frame a second until the process exits.
fn sample_forever(frames: &FrameSource, alerts: &ServerLock<Vec<Alert>>) {
    let Ok(mut direct) = Direct::new() else {
        // Checked in `run` before the port was bound; only a platform with
        // no sampler reaches here, and it already failed there.
        return;
    };
    loop {
        match direct.tick() {
            Ok(frame) => {
                *alerts.write() = direct_alerts(&direct);
                frames.publish(Arc::new(frame));
            }
            Err(error) => eprintln!("sampling failed: {error}"),
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// What start-up says on stderr, as lines rather than as prints.
///
/// Split out so the wording is testable without a running server. The lines
/// carry a live token, so they are stderr and never `tracing`: a credential
/// must not reach a log file.
fn announce_lines(
    port: u16,
    generated: Option<&str>,
    iface: Option<&vitals_server::Interface>,
) -> Vec<String> {
    let mut lines = vec![format!("serving on 0.0.0.0:{port}  scope: read")];
    if let Some(secret) = generated {
        lines.push(format!(
            "generated token (shown once, not stored): {secret}"
        ));
        lines.push("pass --token next time to keep the same pairing".to_owned());
    }
    let Some(iface) = iface else {
        lines.push("no LAN interface found; reachable on this machine only".to_owned());
        return lines;
    };
    // Not `pairing_url`: that one points at `/mobile.html`, which is the
    // desktop's page. This binary ships no web app, so the URL the desktop
    // advertises answers `404 no web app is bundled with this server` here —
    // measured on a phone on 2026-11-29, after a headless server had printed
    // exactly that link. Say what a caller can actually use instead.
    lines.push(format!(
        "pair this server from {}: http://{}:{port} with the token above",
        iface.name, iface.address
    ));
    lines.push(
        "  the mobile web page ships with the desktop app; this server has none, so \
         /mobile.html is a 404"
            .to_owned(),
    );
    lines.push(format!(
        "Prometheus: curl -H 'Authorization: Bearer <token>' http://{}:{port}/metrics",
        iface.address
    ));
    // Named here because it is the one route a person cannot guess at: an
    // agent's configuration wants the address, and the whole point of this
    // server is that there is no desktop to read it from.
    lines.push(format!(
        "MCP for AI agents (read-only): POST http://{}:{port}/mcp with a Bearer token",
        iface.address
    ));
    lines
}

fn announce(port: u16, generated: Option<&str>) {
    let interfaces = vitals_server::interfaces();
    let iface = interfaces.first();
    for line in announce_lines(port, generated, iface) {
        eprintln!("{line}");
    }
    if let Some(iface) = iface {
        warn_if_the_firewall_would_block(iface.address, port);
    }
}

/// Says so when Windows Firewall has no inbound rule for this program.
///
/// The installer creates a rule for `vitals-desktop.exe`; nothing creates one
/// for `vitals`, so this server can bind the port, answer on loopback and be
/// unreachable from every other device. Without this the printed URL looks
/// like a promise and the failure looks like broken pairing (S24-22).
///
/// Silent when the rules cannot be read: "unknown" is not a finding.
#[cfg(windows)]
fn warn_if_the_firewall_would_block(address: std::net::Ipv4Addr, port: u16) {
    let Ok(program) = std::env::current_exe() else {
        return;
    };
    if vitals_win::firewall::inbound_allowed(&program, port) != Some(false) {
        return;
    }
    eprintln!(
        "warning: Windows Firewall has no inbound rule for this program, so another device \
         will not reach {address}:{port} even though this server is listening. Add one as \
         administrator, then start it again:"
    );
    eprintln!(
        "  New-NetFirewallRule -DisplayName 'Vitals LAN (vitals serve)' -Direction Inbound \
         -Action Allow -Program \"{}\" -Protocol TCP -LocalPort {port}",
        program.display()
    );
}

#[cfg(not(windows))]
fn warn_if_the_firewall_would_block(_address: std::net::Ipv4Addr, _port: u16) {}

#[allow(clippy::unnecessary_wraps)]
fn host_info() -> Option<vitals_core::provider::HostInfo> {
    #[cfg(windows)]
    {
        Some(vitals_win::hostinfo::read())
    }
    #[cfg(target_os = "macos")]
    {
        Some(vitals_macos::host_info())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        None
    }
}

#[cfg(any(windows, target_os = "macos"))]
fn direct_alerts(direct: &Direct) -> Vec<Alert> {
    direct.active_alerts()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn direct_alerts(_direct: &Direct) -> Vec<Alert> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_given_token_is_used_verbatim_and_nothing_is_generated() {
        let (set, secret, generated) = tokens(&Options {
            port: 0,
            token: Some("abc".into()),
            control: false,
            mqtt: None,
            mqtt_interval: None,
            json: false,
        });
        assert_eq!(generated, None);
        assert_eq!(secret, "abc");
        assert_eq!(set.scope_for("abc"), Some(Scope::Read));
    }

    #[test]
    fn without_a_token_one_is_generated_and_scoped_read_only() {
        let (set, _, generated) = tokens(&Options {
            port: 0,
            token: None,
            control: false,
            mqtt: None,
            mqtt_interval: None,
            json: false,
        });
        let secret = generated.expect("generated");
        assert!(secret.len() >= 40, "256 bits base64url");
        // Never `Control`: `--control` is refused in `run` before a token is
        // ever minted, so no token this server hands out can kill a process.
        assert_eq!(set.scope_for(&secret), Some(Scope::Read));
    }

    fn iface() -> vitals_server::Interface {
        vitals_server::Interface {
            name: "Ethernet".to_owned(),
            address: std::net::Ipv4Addr::new(192, 168, 1, 20),
            score: 8,
            virtualised: false,
        }
    }

    #[test]
    fn start_up_never_advertises_a_mobile_page_this_server_does_not_have() {
        // The defect this pins, measured on a phone on 2026-11-29: the notes
        // carried the desktop's pairing URL, and a browser that followed it
        // got `404 no web app is bundled with this server`. A printed address
        // is a promise; this binary cannot keep that one.
        let lines = announce_lines(7331, Some("a-secret"), Some(&iface()));
        let text = lines.join("\n");
        // What a pairing URL IS: a URL with the token in its fragment. Asserting
        // on the string `mobile.html` alone would also reject the line that
        // explains the page is not here, which is the useful half of the fix.
        assert!(
            !text.contains("#t="),
            "a pairing URL is the desktop's; here it would be dead: {text}"
        );
        for line in &lines {
            assert!(
                !(line.contains("http") && line.contains("mobile.html")),
                "no line may advertise a URL to a page this server has not got: {line}"
            );
        }
        // And the explanation, so a reader is not left to guess why the address
        // is what they were given instead of a link.
        assert!(
            text.contains("/mobile.html is a 404"),
            "the notes must say the page is not served here: {text}"
        );
        // The positive half: what a caller can really use.
        assert!(
            text.contains("http://192.168.1.20:7331"),
            "the address a device pairs against must be printed: {text}"
        );
        assert!(
            text.contains("/metrics") && text.contains("/mcp"),
            "the two other ways in must still be named: {text}"
        );
        // Only a GENERATED token is echoed: one the caller passed on the
        // command line is theirs already, and these notes are stderr.
        let quiet = announce_lines(7331, None, Some(&iface())).join("\n");
        assert!(
            !quiet.contains("shown once"),
            "no token line when no token was generated: {quiet}"
        );
        assert!(
            quiet.contains("http://192.168.1.20:7331"),
            "the address is printed either way: {quiet}"
        );
    }

    #[test]
    fn a_generated_token_is_still_printed_because_nothing_else_knows_it() {
        let lines = announce_lines(7331, Some("printed-once"), Some(&iface()));
        let text = lines.join("\n");
        assert!(text.contains("printed-once"), "{text}");
        assert!(text.contains("shown once"), "{text}");
    }

    #[test]
    fn no_interface_still_says_where_the_server_is_reachable() {
        let lines = announce_lines(7331, None, None);
        let text = lines.join("\n");
        assert!(text.contains("no LAN interface found"), "{text}");
        assert!(!text.contains("http://"), "no address to promise: {text}");
    }
}
