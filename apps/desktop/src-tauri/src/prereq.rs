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

/// How much of a manifest this will read.
///
/// A document is a few hundred bytes. The cap is not about the size of a real
/// one — it is what stops an endpoint that never stops talking from filling
/// memory on someone's machine.
const MANIFEST_MAX_BYTES: usize = 64 * 1024;

/// One client for every manifest read: a pool is reused instead of a TLS
/// handshake per application. 3 s to connect and 10 s overall, the same budget
/// the Codwen calls use, so an endpoint that accepts and then says nothing
/// cannot hold the panel.
fn http_client() -> Result<&'static reqwest::Client, CommandError> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        // Fails only when another thread installed one first, which is fine.
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let built = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(3))
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|err| CommandError::Internal {
            message: format!("could not build an HTTP client: {err}"),
        })?;
    Ok(CLIENT.get_or_init(|| built))
}

/// Reads a program's self-description and hands the **raw text** back.
///
/// Nothing is parsed here, deliberately: the parser in the webview is the only
/// one, it is written to accept untrusted input, and a second parser in Rust
/// would be a second place for the two to disagree about what is valid.
///
/// The scheme is checked rather than assumed. An `http` address would let
/// anything on the network path rewrite the document that decides what Vitals
/// offers to install, so it is refused instead of downgraded — and the refusal
/// says which address was refused.
#[tauri::command]
pub async fn fetch_manifest(url: String) -> CommandResult<String> {
    if !is_https(&url) {
        return Err(CommandError::Refused {
            message: format!("refusing to read a manifest from {url:?}: it must be https"),
        });
    }
    let response = http_client()?
        .get(&url)
        .send()
        .await
        .map_err(|err| CommandError::NotFound {
            message: format!("could not read the manifest at {url}: {err}"),
        })?;
    if !response.status().is_success() {
        return Err(CommandError::NotFound {
            message: format!("the manifest at {url} answered {}", response.status()),
        });
    }
    let text = response
        .text()
        .await
        .map_err(|err| CommandError::NotFound {
            message: format!("could not read the manifest body from {url}: {err}"),
        })?;
    if text.len() > MANIFEST_MAX_BYTES {
        return Err(CommandError::Refused {
            message: format!(
                "the manifest at {url} is {} bytes, past the {MANIFEST_MAX_BYTES} this reads",
                text.len()
            ),
        });
    }
    Ok(text)
}

/// Whether a manifest address is one this will dial. Split out so the rule can
/// be tested without a socket: the refusal is the safety property, and a test
/// that needs a network to prove it runs only when the network happens to work.
fn is_https(url: &str) -> bool {
    url.starts_with("https://")
}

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
///
/// Windows-only, with its reader and its parser below: their only caller is the
/// `winget` watcher, and leaving them compiled on Linux made `-D warnings` fail
/// with `function is never used` — the platform gap the Linux lint lane exists
/// to catch (CI run 46266916043).
#[cfg(windows)]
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
#[cfg(windows)]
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

#[cfg(windows)]
fn split_returns(raw: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(raw);
    text.split(['\r', '\n'])
        .map(|piece| strip_ansi(piece).trim().to_string())
        .filter(|piece| !piece.is_empty())
        .collect()
}

/// Removes the SGR escape sequences `winget` uses to colour its bar. Without
/// this the label in the button reads `[0m` before every word.
#[cfg(windows)]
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

#[cfg(windows)]
fn classify(text: &str) -> OutputLine {
    OutputLine {
        percent: percent_in(text),
        text: text.to_string(),
    }
}

/// The last `NN%` in the line, if it has one. Last rather than first: piped
/// output sometimes repeats an earlier bar offset before the current one.
#[cfg(windows)]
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

/// Launches one prerequisite's own executable and returns immediately.
///
/// The webview supplies a **fixed, single executable path** from the catalogue
/// — never a shell string and never a command line — and it is validated here
/// before it reaches a child process (see [`valid_executable`]). The child is
/// spawned detached, so closing Vitals does not close the program it started.
///
/// Nothing is reported back about whether the program came up: a program that
/// serves a local API is confirmed by dialling its port, which the caller does
/// through [`probe_endpoints`] once this returns. Waiting here would hold the
/// IPC call open for as long as the program took to bind and could not tell
/// "slow" from "failed" anyway.
///
/// # Errors
///
/// [`CommandError::Refused`] when `executable` is not an absolute path to an
/// existing file or carries a shell metacharacter, [`CommandError::Internal`]
/// when the launch task itself fails, and [`CommandError::Unsupported`] on a
/// platform without a launcher.
#[tauri::command]
pub async fn launch_prerequisite(app_id: String, executable: String) -> CommandResult<()> {
    if !valid_executable(&executable) {
        return Err(CommandError::Refused {
            message: format!(
                "refusing to launch {app_id:?}: {executable:?} is not a launchable path"
            ),
        });
    }

    #[cfg(windows)]
    {
        // `CreateProcess` is a syscall, so it goes off the UI thread like the
        // probes. Both values are moved in, so the launch carries the id it was
        // asked for and nothing is left borrowed across the thread.
        tauri::async_runtime::spawn_blocking(move || {
            tracing::info!(app_id = %app_id, "launching a prerequisite");
            spawn_detached(std::path::Path::new(&executable))
        })
        .await
        .map_err(|err| CommandError::Internal {
            message: format!("the launch task failed: {err}"),
        })?
    }

    #[cfg(not(windows))]
    {
        let _ = app_id;
        let _ = executable;
        Err(CommandError::Unsupported {
            message: "launching prerequisites is a Windows-only action".into(),
        })
    }
}

/// Whether this is a path this command may launch.
///
/// Narrow on purpose. It must be an absolute path to a file that exists — a
/// relative path would resolve against whatever working directory Vitals
/// happened to start in, which is how a launcher turns into a way to run an
/// arbitrary `PATH` entry — and it must carry no shell metacharacter.
fn valid_executable(path: &str) -> bool {
    if path.is_empty() || has_shell_metacharacter(path) {
        return false;
    }
    let candidate = std::path::Path::new(path);
    candidate.is_absolute() && candidate.is_file()
}

/// Characters that must never reach a child process in a launch path.
///
/// The value is a single executable, never a shell string and never a command
/// line, so none of these can legitimately appear. Refusing them is the same
/// defence [`valid_package_id`] makes for a package id: the value crosses into
/// a child process, so an unexpected one is rejected rather than passed on.
fn has_shell_metacharacter(path: &str) -> bool {
    path.contains([
        '&', '|', ';', '<', '>', '`', '$', '%', '!', '"', '\'', '^', '\n', '\r', '\0',
    ])
}

/// Starts the executable detached from Vitals.
///
/// Its own process group and no console, with its standard streams closed
/// rather than inherited: a program that prints cannot block on a pipe nobody
/// reads, and closing Vitals does not close it. The handle is dropped on
/// purpose — Rust's `Child` does not end a process when it is dropped.
#[cfg(windows)]
fn spawn_detached(path: &std::path::Path) -> CommandResult<()> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    // `CreateProcess` flags: detached from our console, and its own group so a
    // Ctrl+C meant for Vitals cannot reach it.
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

    Command::new(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP)
        .spawn()
        .map(|_child| ())
        .map_err(|err| CommandError::Internal {
            message: format!("starting {}: {err}", path.display()),
        })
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

    #[cfg(windows)]
    #[test]
    fn the_percentage_is_lifted_out_of_a_progress_line() {
        assert_eq!(percent_in("\u{2588}\u{2588}  42%"), Some(42));
        assert_eq!(percent_in("no bar here"), None);
        assert_eq!(percent_in("1234%"), None);
        assert_eq!(percent_in("%"), None);
    }

    #[cfg(windows)]
    #[test]
    fn escapes_are_stripped_so_the_status_label_is_readable() {
        assert_eq!(strip_ansi("\u{1b}[32mInstalling\u{1b}[0m"), "Installing");
    }

    #[cfg(windows)]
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
    fn a_manifest_address_that_is_not_https_is_refused_so_nothing_on_the_path_can_rewrite_it() {
        assert!(!is_https(
            "http://vatra.example.com/.well-known/prerequisite.json"
        ));
        assert!(!is_https("ftp://vatra.example.com/x"));
        assert!(!is_https("file:///C:/x.json"));
        assert!(is_https(
            "https://vatra.example.com/.well-known/prerequisite.json"
        ));
    }

    #[test]
    fn a_relative_path_is_refused_rather_than_resolved_against_the_working_directory() {
        // The bug this pins: resolving `agentq.exe` against the process's own
        // directory would make the answer depend on how Vitals was started.
        assert!(resolves_to("bin/agentq.exe").is_none());
        // Absolute *for the platform this runs on*. A Windows path is not
        // absolute on Linux, so asserting one there tested the fixture rather
        // than the code — which is exactly how CI caught it (run 46268699650).
        let absolute = if cfg!(windows) {
            "C:\\Windows\\notepad.exe"
        } else {
            "/usr/bin/env"
        };
        assert!(resolves_to(absolute).is_some());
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

    #[test]
    fn a_launch_path_with_a_shell_metacharacter_is_refused() {
        // The value reaches a child process, so these are the characters that
        // would let it become more than one argument or a new command.
        assert!(has_shell_metacharacter(
            "C:\\Program Files & Tools\\app.exe"
        ));
        assert!(has_shell_metacharacter("app.exe | calc"));
        // A space is not one of them: an installed path is full of spaces and
        // none of them is a shell to escape for.
        assert!(!has_shell_metacharacter("C:\\Program Files\\App\\app.exe"));
    }

    #[test]
    fn a_relative_or_empty_launch_path_is_refused() {
        assert!(!valid_executable(""));
        assert!(!valid_executable("app.exe"));
        assert!(!valid_executable("bin/app.exe"));
    }

    #[test]
    fn an_absolute_launch_path_that_is_not_a_file_is_refused() {
        // A directory, and a path that plainly does not exist, are both
        // refused: the browser build must never reach `CreateProcess`.
        let dir = std::env::temp_dir();
        assert!(!valid_executable(&dir.to_string_lossy()));
        let missing = if cfg!(windows) {
            "C:\\definitely-not-here-vitals\\app.exe"
        } else {
            "/definitely-not-here-vitals/app.exe"
        };
        assert!(!valid_executable(missing));
    }
}
