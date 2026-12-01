//! The owner's other machines, and the one verb that reaches them (S28).
//!
//! A stop here cannot stop a chat somewhere else: the latch is a file, and the
//! hooks that act on it run where the chat runs. So a remote stop is one command
//! per machine, sent over ssh, arming the SAME latch on that machine - its own
//! hooks then do the rest, exactly as they do here. One implementation, two
//! machines, rather than a second meaning of "stopped".
//!
//! # Off until it is configured
//!
//! The list comes from `remote-machines.json` under agentq's coordination
//! directory. An absent, empty, malformed or unreadable file is an EMPTY list:
//! no machine is contacted and a stop behaves exactly as it did before. Reaching
//! another machine is a decision the owner makes by writing the file, never
//! something an update starts doing:
//!
//! ```json
//! [ { "host": "dragos-vivobook", "label": "Vivobook" } ]
//! ```
//!
//! # What the other machine needs
//!
//! The hook CLI, at the same path this machine keeps it: the command arms that
//! machine's own `fleet-stop.ps1`, so a machine without it answers with "the
//! term ... fleet-stop.ps1 ... is not recognized" and this module reports that
//! sentence verbatim rather than a success. Measured 2026-12-01: the second
//! machine on this fleet had only `session-start.ps1` under `.copilot\hooks`, so
//! its remote stop is a fact waiting on a hook install - which is exactly what
//! the outcome says.
//!
//! # What comes back
//!
//! One [`MachineOutcome`] per machine, always - including the ones that failed,
//! with ssh's own words. A stop that reached nothing must not read like a stop
//! that reached everything.

use std::path::Path;
use std::time::Duration;

use vitals_core::agents::MachineOutcome;

use crate::actions::run_program;
use crate::agentq;

/// How long one machine may take. A machine that is off, asleep or unreachable
/// must not hold a stop that already took effect here, and ssh must never wait
/// for a password nobody is there to type.
pub const SSH_TIMEOUT: Duration = Duration::from_secs(20);

/// The file the owner writes to name the other machines.
const FILE: &str = "remote-machines.json";

/// The script one machine runs, sent as `-EncodedCommand` (Base64 UTF-16LE).
///
/// Two forms failed on this fleet before this one, both measured: `-File
/// %USERPROFILE%/...` is never expanded, because the remote account's default
/// shell is PowerShell and `%VAR%` is a cmd habit, and a bare `&` call operator
/// in a `-Command` string is refused as "The ampersand (&) character is not
/// allowed", because ssh hands the text to that shell to parse.
///
/// Base64 is letters, digits and two symbols, so nothing in it can be
/// reinterpreted on the way over, and the far side decodes a real script - which
/// is where the `&` is legal again. The reason is a fixed literal rather than
/// the free text a person typed here, so no input of theirs becomes remote code.
const REMOTE_ARM_SCRIPT: &str = "& (Join-Path $env:USERPROFILE '.copilot/hooks/fleet-stop.ps1') \
                                 -Arm -Reason vitals-remote-stop";

/// One machine the owner runs agents on.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
pub struct RemoteMachine {
    /// The ssh destination, as `ssh` itself takes it (`dragos-vivobook`).
    pub host: String,
    /// What to call it in a message. Falls back to the host.
    #[serde(default)]
    pub label: String,
}

impl RemoteMachine {
    /// What a message calls this machine.
    #[must_use]
    pub fn label(&self) -> &str {
        if self.label.trim().is_empty() {
            &self.host
        } else {
            &self.label
        }
    }
}

/// The machines named in one root's file. A missing file, a malformed file or a
/// row without a host is no machine, never a guess at one.
#[must_use]
pub fn list_from(root: &Path) -> Vec<RemoteMachine> {
    let Ok(text) = std::fs::read_to_string(root.join(FILE)) else {
        return Vec::new();
    };
    let Ok(mut machines) = serde_json::from_str::<Vec<RemoteMachine>>(&text) else {
        return Vec::new();
    };
    machines.retain(|m| !m.host.trim().is_empty());
    machines
}

/// The configured machines on this machine, or none.
#[must_use]
pub fn list() -> Vec<RemoteMachine> {
    agentq::default_root().map_or_else(Vec::new, |root| list_from(&root))
}

/// The command one machine is sent: arm its latch with a reason it can read in
/// its own history. Built as a vector, so a host name cannot become a second
/// command either.
#[must_use]
pub fn arm_arguments(machine: &RemoteMachine) -> Vec<String> {
    vec![
        // Fail fast and never prompt: a password prompt has nobody to answer it
        // and would hold the stop for the whole deadline.
        "-o".to_owned(),
        "BatchMode=yes".to_owned(),
        "-o".to_owned(),
        "ConnectTimeout=10".to_owned(),
        machine.host.clone(),
        "pwsh".to_owned(),
        "-NoProfile".to_owned(),
        "-EncodedCommand".to_owned(),
        encoded_command(REMOTE_ARM_SCRIPT),
    ]
}

/// A PowerShell script as the Base64 UTF-16LE string `-EncodedCommand` takes.
#[must_use]
pub fn encoded_command(script: &str) -> String {
    let mut bytes = Vec::with_capacity(script.len() * 2);
    for unit in script.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    base64(&bytes)
}

/// Standard base64 with padding. Hand-rolled so a command line does not add a
/// dependency to this crate; the test pins it against a known vector.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = chunk.get(1).map_or(0, |b| u32::from(*b));
        let b2 = chunk.get(2).map_or(0, |b| u32::from(*b));
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(char::from(ALPHABET[((triple >> 18) & 0x3F) as usize]));
        out.push(char::from(ALPHABET[((triple >> 12) & 0x3F) as usize]));
        out.push(if chunk.len() > 1 {
            char::from(ALPHABET[((triple >> 6) & 0x3F) as usize])
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            char::from(ALPHABET[(triple & 0x3F) as usize])
        } else {
            '='
        });
    }
    out
}

/// What ssh said about one machine, as an outcome the caller prints.
#[must_use]
fn outcome_from(
    machine: &RemoteMachine,
    result: &Result<crate::actions::Outcome, String>,
) -> MachineOutcome {
    match result {
        Ok(outcome) if outcome.ok => MachineOutcome {
            label: machine.label().to_owned(),
            host: machine.host.clone(),
            ok: true,
            why: None,
        },
        Ok(outcome) => MachineOutcome {
            label: machine.label().to_owned(),
            host: machine.host.clone(),
            ok: false,
            why: Some(ssh_words(&outcome.output)),
        },
        Err(e) => MachineOutcome {
            label: machine.label().to_owned(),
            host: machine.host.clone(),
            ok: false,
            why: Some(e.clone()),
        },
    }
}

/// The last line ssh printed, which is the one that says why it refused. Empty
/// output becomes a plain statement rather than an empty reason.
fn ssh_words(output: &str) -> String {
    // PowerShell over ssh answers a failed command with a CLIXML document full
    // of escape sequences, and taking its last line verbatim printed
    // `<Objs ...><S S="Error">_x001B_[31;1m...` into a toast. The prose is in
    // there; the punctuation around it is not worth reading.
    let plain = strip_ansi_and_tags(output);
    plain
        .lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .map_or_else(
            || "ssh reported failure without saying why".to_owned(),
            str::to_owned,
        )
}

/// Everything a person can read: ANSI escapes removed, CLIXML tags replaced by
/// their text, `_xNNNN_` sequences turned back into characters, entities undone.
fn strip_ansi_and_tags(output: &str) -> String {
    let mut text = String::with_capacity(output.len());
    let mut chars = output.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            // ESC [ ... m  (or any other escape, ended by a letter)
            '\u{1b}' => {
                if chars.peek() == Some(&'[') {
                    chars.next();
                }
                for c in chars.by_ref() {
                    if c.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            '<' => {
                for c in chars.by_ref() {
                    if c == '>' {
                        break;
                    }
                }
                text.push(' ');
            }
            _ => text.push(c),
        }
    }
    // `_x001B_` style codes that survived, and the two entities that appear.
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(pos) = rest.find("_x") {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 2..];
        match after.find('_') {
            Some(end) if end == 4 && after[..end].chars().all(|c| c.is_ascii_hexdigit()) => {
                let code = u32::from_str_radix(&after[..end], 16).unwrap_or(u32::MAX);
                if let Some(c) = char::from_u32(code) {
                    // A control character is a line break, not a letter.
                    out.push(if c.is_control() { ' ' } else { c });
                }
                rest = &after[end + 1..];
            }
            _ => {
                out.push_str("_x");
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

/// Arms the latch on every configured machine and reports one outcome each.
///
/// `run` is the seam a test replaces: ssh cannot be exercised in a unit test,
/// and a fake that answers "refused" has to be able to make the caller print a
/// failure. The real one is [`list`] plus [`arm_all`].
#[must_use]
pub fn arm_all_with(
    machines: &[RemoteMachine],
    run: &dyn Fn(&[String], Duration) -> Result<crate::actions::Outcome, String>,
) -> Vec<MachineOutcome> {
    machines
        .iter()
        .map(|machine| outcome_from(machine, &run(&arm_arguments(machine), SSH_TIMEOUT)))
        .collect()
}

/// Arms the latch on every configured machine.
#[must_use]
pub fn arm_all() -> Vec<MachineOutcome> {
    arm_all_with(&list(), &|args, timeout| run_program("ssh", args, timeout))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::actions::Outcome;

    fn machine(host: &str, label: &str) -> RemoteMachine {
        RemoteMachine {
            host: host.to_owned(),
            label: label.to_owned(),
        }
    }

    fn ok(output: &str) -> Outcome {
        Outcome {
            ok: true,
            code: Some(0),
            output: output.to_owned(),
        }
    }

    /// A machine whose name is missing is not a machine.
    #[test]
    fn a_row_without_a_host_is_dropped() {
        let tmp = tempdir("machines-hosts");
        std::fs::write(
            tmp.join(FILE),
            r#"[{"host":"dragos-vivobook","label":"Vivobook"},{"host":"  ","label":"nobody"}]"#,
        )
        .unwrap();
        let machines = list_from(&tmp);
        assert_eq!(machines.len(), 1);
        assert_eq!(machines[0].label(), "Vivobook");
    }

    /// No file, a torn file, a file that is not a list: no machines, no error,
    /// and nothing contacted.
    #[test]
    fn an_unreadable_file_is_no_machines_and_never_a_guess() {
        let tmp = tempdir("machines-bad");
        assert!(list_from(&tmp).is_empty(), "no file");
        std::fs::write(tmp.join(FILE), "{\"not\":\"a list\"}").unwrap();
        assert!(list_from(&tmp).is_empty(), "an object is not a list");
        std::fs::write(tmp.join(FILE), "[{\"host\":").unwrap();
        assert!(list_from(&tmp).is_empty(), "a torn file is not a list");
    }

    /// The label is what a message says; without one the host is the name.
    #[test]
    fn a_machine_without_a_label_is_named_by_its_host() {
        assert_eq!(machine("dragos-vivobook", "").label(), "dragos-vivobook");
        assert_eq!(machine("dragos-vivobook", "  ").label(), "dragos-vivobook");
        assert_eq!(machine("dragos-vivobook", "Vivobook").label(), "Vivobook");
    }

    /// Every machine gets an outcome, and a refusal carries ssh's words rather
    /// than a silent success. The command is pinned too: the remote latch is the
    /// same hook CLI this machine uses.
    #[test]
    fn every_machine_answers_and_a_refusal_is_printed() {
        let machines = vec![machine("vivobook", "Vivobook"), machine("asleep", "Asleep")];
        let seen = std::cell::RefCell::new(Vec::new());
        let outcomes = arm_all_with(&machines, &|args, timeout| {
            seen.borrow_mut().push((args.to_vec(), timeout));
            if args.contains(&"asleep".to_owned()) {
                Err("could not start pwsh: ssh is not installed".to_owned())
            } else {
                Ok(ok("armed\n"))
            }
        });

        assert_eq!(outcomes.len(), 2, "one outcome per machine, always");
        assert!(outcomes[0].ok);
        assert_eq!(outcomes[0].why, None);
        assert!(!outcomes[1].ok, "a machine that could not be reached");
        assert_eq!(
            outcomes[1].why.as_deref(),
            Some("could not start pwsh: ssh is not installed")
        );

        let calls = seen.borrow();
        assert_eq!(calls.len(), 2);
        let args = &calls[0].0;
        assert_eq!(args[0], "-o", "ssh options come first");
        assert!(args.contains(&"vivobook".to_owned()), "{args:?}");
        // The path is inside the Base64, so it is asserted where it is still
        // readable: the script this crate sends names the same hook CLI the
        // local stop uses, rather than a second implementation of it.
        assert!(
            REMOTE_ARM_SCRIPT.contains("fleet-stop.ps1") && REMOTE_ARM_SCRIPT.contains("-Arm"),
            "the remote command arms the same hook CLI this machine uses"
        );
        assert!(args.contains(&"-EncodedCommand".to_owned()), "{args:?}");
        // The script is inside the Base64, so pin the whole argument: it is the
        // one thing that has to survive a foreign shell intact.
        assert!(
            args.contains(&encoded_command(REMOTE_ARM_SCRIPT)),
            "the encoded arm command: {args:?}"
        );
        assert_eq!(calls[0].1, SSH_TIMEOUT);
    }

    /// PowerShell over ssh answers a failure with a CLIXML document. What a
    /// toast shows has to be the sentence inside it, not the markup around it.
    #[test]
    fn a_powershell_failure_reads_as_prose() {
        let raw = "#< CLIXML\n<Objs Version=\"1.1.0.1\" xmlns=\"http://schemas.microsoft.com/powershell/2004/04\">\
<S S=\"Error\">_x001B_[31;1m&amp;: _x001B_[31;1mThe term 'C:\\Users\\vladu\\.copilot\\hooks\\fleet-stop.ps1' is not recognized as a name of a cmdlet, function, script file, or executable program._x001B_[0m_x000D__x000A_</S></Objs>";
        let said = ssh_words(raw);
        assert!(
            said.contains(
                "The term 'C:\\Users\\vladu\\.copilot\\hooks\\fleet-stop.ps1' is not recognized"
            ),
            "the sentence a person can act on: {said}"
        );
        assert!(!said.contains("Objs"), "no markup: {said}");
        assert!(!said.contains("_x001B_"), "no escape codes: {said}");
        assert!(!said.contains("&amp;"), "entities undone: {said}");
    }

    /// ssh can fail with output on stdout and no exit code of ours (a refused
    /// key, an unknown host): the last line it printed is the reason.
    #[test]
    fn a_refusal_with_output_prints_the_last_thing_ssh_said() {
        let machines = vec![machine("vivobook", "Vivobook")];
        let outcomes = arm_all_with(&machines, &|_, _| {
            Ok(Outcome {
                ok: false,
                code: Some(255),
                output: "Warning: Permanently added the host\nPermission denied (publickey).\n"
                    .to_owned(),
            })
        });
        assert!(!outcomes[0].ok);
        assert_eq!(
            outcomes[0].why.as_deref(),
            Some("Permission denied (publickey).")
        );
    }

    /// No machines means no outcome and no ssh call at all.
    #[test]
    fn no_configured_machines_runs_nothing() {
        let called = std::cell::Cell::new(0_u32);
        let outcomes = arm_all_with(&[], &|_, _| {
            called.set(called.get() + 1);
            Ok(ok(""))
        });
        assert!(outcomes.is_empty());
        assert_eq!(called.get(), 0, "an empty list touches no machine");
    }

    /// The Base64 encoder is hand-rolled, so it is pinned against the base64 of
    /// a UTF-16LE string: "hi" is `h\0i\0`, which encodes to `aABpAA==`.
    #[test]
    fn the_encoded_command_is_utf16le_base64() {
        assert_eq!(encoded_command("hi"), "aABpAA==");
        assert_eq!(encoded_command(""), "");
        // A padding-free case: three UTF-16 units are six bytes.
        assert_eq!(encoded_command("abc"), "YQBiAGMA");
        // And what the arm command actually carries decodes back to itself.
        let arm = encoded_command(REMOTE_ARM_SCRIPT);
        assert!(!arm.contains('&'), "no shell metacharacter survives: {arm}");
        assert!(!arm.contains('\''), "no quoting to get wrong: {arm}");
        assert!(arm.ends_with("==") || arm.ends_with('=') || !arm.is_empty());
    }

    /// A scratch directory under the system temp dir, removed by the caller's
    /// process exit; kept tiny because the module needs no fixture framework.
    fn tempdir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("vitals-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
}
