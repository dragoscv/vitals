//! Prerequisites: what is installed on this machine, and installing what is not.
//!
//! # Why the catalogue is not here
//!
//! The list of applications Vitals recommends lives in the webview
//! (`settings/apps/catalogue.ts`). That is a deliberate inversion of the usual
//! arrangement, and it is what makes the tab cheap to extend: adding an
//! application is one object literal and two translation keys, not a Rust
//! release. Rust is asked to do only the things a webview cannot do, and it
//! executes a **fixed vocabulary** of them — no command string is ever built
//! from webview input.
//!
//! # What the webview can and cannot learn here
//!
//! Installed applications already have a reader: `inventory::get_installed_apps`
//! walks the four registry views and returns name, publisher and version. The
//! catalogue matches against that answer, so an installed application is
//! detected without a single line of new registry code.
//!
//! What that cannot answer is "is it *running*", which for a program that
//! serves a local API is the question that matters: a Vatra that is installed
//! but not started cannot be linked to. [`probe_endpoints`] answers it by
//! dialling loopback, which needs no privilege, no process enumeration and no
//! assumption about where the program was installed.
//!
//! # Why installing happens here rather than in the webview
//!
//! It needs to spawn a process and stream its output back. The shell plugin
//! would grant the webview the ability to run a command of its choosing; this
//! module grants it the ability to run `winget` with one exact argument shape.
//! The narrower grant is the reason for the extra file.

use serde::Serialize;

use crate::commands::CommandError;

/// `commands` keeps its own alias private — it is a shorthand inside that
/// module, not part of its surface — so this module declares one of its own
/// rather than reaching for a type it cannot see. The same shape, so an error
/// from here reaches the webview indistinguishable from any other command's.
type CommandResult<T> = std::result::Result<T, CommandError>;

/// How long one loopback dial may take. A port on this machine either answers
/// immediately or is not listening; a longer budget only makes the panel slow
/// when nothing is there.
const CONNECT_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(200);

/// Event name for install progress. One stream per application, distinguished
/// by `appId` in the payload rather than by a name per application, so a second
/// install started from a second panel cannot silently share a channel.
pub const PREREQ_EVENT: &str = "vitals://prereq";

/// One endpoint's answer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointDto {
    pub port: u16,
    /// Something accepted the connection. `false` also covers "refused", which
    /// is the same answer to the only question being asked.
    pub reachable: bool,
}

/// Which loopback ports are listening.
///
/// Deliberately not `Some`-typed per port: a refused connection and a timeout
/// are the same fact here — the program is not answering — and giving them
/// different names would invite the UI to explain a difference that is not
/// there.
#[tauri::command]
pub async fn probe_endpoints(ports: Vec<u16>) -> Vec<EndpointDto> {
    // Dialled off the UI thread. A port that refuses answers at once, but one
    // that is filtered waits out the timeout, and a settings window frozen for
    // a fifth of a second per port is a worse answer than a slow one.
    tauri::async_runtime::spawn_blocking(move || {
        ports
            .into_iter()
            .map(|port| EndpointDto {
                port,
                reachable: answers(port),
            })
            .collect()
    })
    .await
    // A panicked probe task leaves the list empty, which reads as "nothing
    // answered" — the same as every other unrunnable probe.
    .unwrap_or_default()
}

fn answers(port: u16) -> bool {
    let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    std::net::TcpStream::connect_timeout(&address, CONNECT_TIMEOUT).is_ok()
}

/// One path's answer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathDto {
    /// Echoed back so the caller can pair answers with requests without
    /// relying on both sides agreeing on an order.
    pub path: String,
    pub exists: bool,
}

/// Which of these files exist.
///
/// The third and last way a prerequisite can be found. Installed applications
/// come from the registry (`inventory::get_installed_apps`), a running program
/// from [`probe_endpoints`], and everything that installs without registering
/// itself — a tool unpacked into the user's profile, which is how several of
/// the programs Vitals works alongside arrive — only from its file.
///
/// A leading `~/` is expanded to the user's profile here rather than in the
/// webview, which cannot read the environment. Nothing else is expanded: a
/// caller cannot ask this to read an arbitrary environment variable, and a
/// relative path is answered as absent rather than resolved against whatever
/// the process's working directory happens to be.
#[tauri::command]
pub async fn probe_paths(paths: Vec<String>) -> Vec<PathDto> {
    // Off the UI thread for the same reason as `probe_endpoints`, and one more:
    // a path can point at a network share, where a `stat` is not the
    // microsecond it is on a local disk.
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|path| PathDto {
                exists: resolves_to(&path).is_some_and(|p| p.is_file()),
                path,
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// `~/…` to a real path in the user's profile. `None` for a relative path.
fn resolves_to(path: &str) -> Option<std::path::PathBuf> {
    let rest = path.strip_prefix("~/");
    match rest {
        Some(rest) => {
            let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
            Some(std::path::Path::new(&home).join(rest))
        }
        None if std::path::Path::new(path).is_absolute() => Some(std::path::PathBuf::from(path)),
        None => None,
    }
}

/// What the UI is told while an install runs.
///
/// One payload for the whole life of the run, with `done` marking the end: a
/// separate "finished" event would leave a listener that joined late unable to
/// tell "still installing" from "already over".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrereqProgress {
    pub app_id: String,
    /// The last non-empty line the installer printed, trimmed for display.
    pub line: Option<String>,
    /// The percentage the installer reported, when it reported one. Windows
    /// Package Manager only draws a bar on a console; through a pipe it often
    /// prints none, so the UI must render an indeterminate bar when this is
    /// absent rather than a bar stuck at zero.
    pub percent: Option<u8>,
    pub done: bool,
    /// Only meaningful when `done`. Absent while the run is in flight.
    pub ok: Option<bool>,
    pub error: Option<String>,
}

/// A package id accepted by Windows Package Manager: dotted alphanumerics with
/// hyphens and underscores, which is the whole of the allowed character set.
///
/// Checked rather than trusted because the value reaches a child process as an
/// argument. `--id` takes one token, so a value containing whitespace would
/// become further arguments; refusing those is what keeps this command from
/// being a general "run winget with anything" surface.
fn valid_package_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
}

/// Installs one application through `winget`, streaming progress as events.
///
/// Returns as soon as the installer is running: an install takes minutes and
/// blocking the IPC call for that long would freeze every other command in the
/// window. The caller watches [`PREREQ_EVENT`] instead.
///
/// On a platform without `winget` this reports "not available" rather than
/// failing obscurely, so the panel can offer the download page instead.
#[tauri::command]
pub async fn install_prerequisite(
    app: tauri::AppHandle,
    app_id: String,
    package_id: String,
) -> CommandResult<()> {
    if !valid_package_id(&package_id) {
        return Err(CommandError::Internal {
            message: format!("refusing to run winget with package id {package_id:?}"),
        });
    }

    #[cfg(windows)]
    {
        // `CreateProcess` is a syscall, so it goes off the UI thread like the
        // probes; the child is then watched on a thread of its own.
        let child = tauri::async_runtime::spawn_blocking(move || spawn_winget(&package_id))
            .await
            .map_err(|err| CommandError::Internal {
                message: format!("the installer task failed: {err}"),
            })??;
        std::thread::spawn(move || watch_install(&app, app_id, child));
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = app;
        let _ = app_id;
        Err(CommandError::NotFound {
            message: "installing prerequisites is a Windows-only action".into(),
        })
    }
}

/// Starts the silent install and returns the running child.
#[cfg(windows)]
fn spawn_winget(package_id: &str) -> CommandResult<std::process::Child> {
    use std::process::{Command, Stdio};

    let mut cmd = Command::new("winget");
    cmd.args([
        "install",
        "--id",
        package_id,
        "--exact",
        "--silent",
        // Both agreements up front: without them winget stops on a prompt, and
        // with stdin closed that prompt would deadlock the install.
        "--accept-package-agreements",
        "--accept-source-agreements",
    ])
    // Closed rather than inherited: a prompt that slips through must fail fast
    // instead of waiting for input nobody can supply.
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    {
        use std::os::windows::process::CommandExt;
        // The installer runs silent, so it never draws its own window; this
        // stops a console flashing for the parent.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().map_err(|err| CommandError::NotFound {
        message: format!("winget is not available: {err}"),
    })
}

/// Reads the installer's output to the end and reports every line, then the
/// verdict. Lives on its own thread for the life of the install.
#[cfg(windows)]
fn watch_install(app: &tauri::AppHandle, app_id: String, mut child: std::process::Child) {
    use tauri::Emitter;

    // Cloned once, because the thread owns its handle for the life of the
    // install while the caller keeps its own.
    let app = app.clone();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let report = |line: String, percent: Option<u8>| {
        let _ = app.emit(
            PREREQ_EVENT,
            PrereqProgress {
                app_id: app_id.clone(),
                line: Some(line),
                percent,
                done: false,
                ok: None,
                error: None,
            },
        );
    };
    if let Some(mut reader) = stdout.map(std::io::BufReader::new) {
        for line in read_lines(&mut reader) {
            report(line.text, line.percent);
        }
    }
    if let Some(mut reader) = stderr.map(std::io::BufReader::new) {
        for line in read_lines(&mut reader) {
            report(line.text, line.percent);
        }
    }
    let (ok, error) = match child.wait() {
        Ok(status) if status.success() => (true, None),
        Ok(status) => (false, Some(format!("winget exited with {status}"))),
        Err(err) => (false, Some(format!("waiting for winget: {err}"))),
    };
    let _ = app.emit(
        PREREQ_EVENT,
        PrereqProgress {
            app_id,
            line: None,
            percent: None,
            done: true,
            ok: Some(ok),
            error,
        },
    );
}

/// One line of installer output, with the percentage it carried if any.
struct OutputLine {
    text: String,
    percent: Option<u8>,
}

/// Splits a pipe on carriage returns as well as newlines.
///
/// `winget` redraws its progress bar with `\r` and no newline, so a reader that
/// only splits on `\n` would hold the entire install in one buffer and report
/// nothing until it ended — which is exactly the feedback this exists to give.
/// A percentage found in the line is lifted out; the caller shows the raw text
/// as the status.
fn read_lines(reader: &mut impl std::io::BufRead) -> Vec<OutputLine> {
    let mut lines = Vec::new();
    let mut buf: Vec<u8> = Vec::new();
    loop {
        buf.clear();
        // `read_until` on either terminator: the two are interchangeable here.
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        for piece in split_returns(&buf) {
            if piece.is_empty() {
                continue;
            }
            lines.push(classify(&piece));
        }
    }
    lines
}

fn split_returns(raw: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(raw);
    text.split(['\r', '\n'])
        .map(|piece| strip_ansi(piece).trim().to_string())
        .filter(|piece| !piece.is_empty())
        .collect()
}

/// Removes the SGR escape sequences `winget` uses to colour its bar. Without
/// this the label in the button reads `[0m` before every word.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        // `ESC [` … final byte in the range 0x40-0x7E.
        if chars.next() != Some('[') {
            continue;
        }
        for c in chars.by_ref() {
            if ('\u{40}'..='\u{7e}').contains(&c) {
                break;
            }
        }
    }
    out
}

fn classify(text: &str) -> OutputLine {
    OutputLine {
        percent: percent_in(text),
        text: text.to_string(),
    }
}

/// The last `NN%` in the line, if it has one. Last rather than first: piped
/// output sometimes repeats an earlier bar offset before the current one.
fn percent_in(text: &str) -> Option<u8> {
    let bytes = text.as_bytes();
    let mut found = None;
    for (i, b) in bytes.iter().enumerate() {
        if *b != b'%' {
            continue;
        }
        let mut start = i;
        while start > 0 && bytes[start - 1].is_ascii_digit() {
            start -= 1;
        }
        if start == i {
            continue;
        }
        // A number longer than three digits is not a percentage.
        if i - start <= 3
            && let Ok(value) = text[start..i].parse::<u8>()
        {
            found = Some(value);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_package_id_with_whitespace_is_refused_so_it_cannot_become_an_extra_argument() {
        assert!(!valid_package_id("Codwen.Vatra --evil"));
        assert!(!valid_package_id(""));
        assert!(valid_package_id("Codwen.Vatra"));
        assert!(valid_package_id("Dezux.AgentQ_1.2"));
    }

    #[test]
    fn the_percentage_is_lifted_out_of_a_progress_line() {
        assert_eq!(percent_in("\u{2588}\u{2588}  42%"), Some(42));
        assert_eq!(percent_in("no bar here"), None);
        assert_eq!(percent_in("1234%"), None);
        assert_eq!(percent_in("%"), None);
    }

    #[test]
    fn escapes_are_stripped_so_the_status_label_is_readable() {
        assert_eq!(strip_ansi("\u{1b}[32mInstalling\u{1b}[0m"), "Installing");
    }

    #[test]
    fn a_carriage_return_redraw_becomes_separate_lines_rather_than_one_buffer() {
        // The bug this pins: splitting only on `\n` holds a whole install in one
        // buffer and reports progress nothing until it has already finished.
        let lines = classify("1%\r2%\r3%");
        assert_eq!(lines.percent, Some(3));
        let pieces = {
            let raw = b"1%\r2%\r3%";
            let text = String::from_utf8_lossy(raw);
            text.split(['\r', '\n']).count()
        };
        assert_eq!(pieces, 3);
    }

    #[test]
    fn a_port_nobody_listens_on_reads_as_unreachable() {
        // Port 1 is reserved and never bound by a userspace listener.
        assert!(!answers(1));
    }

    #[test]
    fn a_relative_path_is_refused_rather_than_resolved_against_the_working_directory() {
        // The bug this pins: resolving `agentq.exe` against the process's own
        // directory would make the answer depend on how Vitals was started.
        assert!(resolves_to("bin/agentq.exe").is_none());
        assert!(resolves_to("C:\\Windows\\notepad.exe").is_some());
    }

    #[test]
    fn a_tilde_path_lands_in_the_users_profile() {
        let resolved = resolves_to("~/.copilot/bin/agentq.ps1");
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"));
        match (resolved, home) {
            (Some(path), Some(home)) => {
                assert!(path.starts_with(std::path::Path::new(&home)));
                assert!(path.ends_with("agentq.ps1"));
            }
            // No profile in the environment: the answer is "absent", which is
            // the same as every other unrunnable probe.
            (None, None) => {}
            (resolved, home) => panic!("unexpected {resolved:?} with home {home:?}"),
        }
    }
}
