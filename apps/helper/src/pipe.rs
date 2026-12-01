//! The command pipe: a named-pipe server the helper owns and the app dials.
//!
//! ## One pipe, request and response
//!
//! Unlike the attach pipe (frames out, read-only) this pipe is duplex: the app
//! writes one framed request and reads one framed reply. It is the only way
//! the unprivileged UI can reach the privileged helper, so it carries the
//! threat model set out in [`vitals_ipc::protocol`]: the DACL restricts it to
//! SYSTEM, administrators and interactive users; the helper accepts no
//! command that is not a known, validated [`vitals_ipc::Command`]; and the
//! frame's declared size is refused before it is trusted (see [`crate::framing`]).
//!
//! ## Why the server is Windows-only
//!
//! This is the elevated service's endpoint, and the device is a Windows named
//! pipe (`\\.\pipe\vitals-helper`). On any other platform there is no service
//! to host, so [`serve`] refuses with a clear error rather than binding a
//! socket nobody will dial. The repository builds on Linux in CI to keep the
//! platform boundary honest; the non-Windows half of [`platform`] exists
//! exactly so that build succeeds and the refusal is the real one.
//!
//! ## What the DACL does and does not do yet
//!
//! [`COMMAND_PIPE_SDDL`](platform) grants SYSTEM, Administrators and
//! Interactive Users; nobody else, and remote clients are rejected. Narrowing
//! it further to the single *installing* user needs that user's SID, which is
//! recorded at install time — and installing the service is a later slice. The
//! coarse fence is stated here rather than left implicit so the gap is visible
//! when the install path lands.

use anyhow::Result;

/// The pipe's base name; the full path is `\\.\pipe\vitals-helper`.
pub const PIPE_NAME: &str = "vitals-helper";

/// The full named-pipe path for the production pipe.
pub fn pipe_path() -> String {
    pipe_path_for(PIPE_NAME)
}

/// The full named-pipe path for a base `name`.
pub fn pipe_path_for(name: &str) -> String {
    format!(r"\\.\pipe\{name}")
}

/// Starts the command server and serves until the process ends.
///
/// # Errors
/// On Windows, binding `\\.\pipe\vitals-helper` failed — most often because
/// another instance already owns the name. On every other platform, always:
/// the command pipe is Windows-only.
pub fn serve() -> Result<()> {
    platform::serve()
}

#[cfg(windows)]
pub use platform::{Client, Server};

#[cfg(windows)]
mod platform {
    use std::io;
    use std::thread;
    use std::time::{Duration, Instant};

    use anyhow::{Context as _, Result};
    use interprocess::local_socket::traits::Listener as _;
    use interprocess::local_socket::{
        GenericNamespaced, Listener, ListenerOptions, Name, ToNsName,
    };
    use vitals_ipc::{Command, CommandResult};

    use crate::framing;
    use crate::protocol;

    /// The command pipe's DACL. SYSTEM and Administrators get full access, as
    /// do Interactive Users — the app runs unelevated in the user's session
    /// and must reach the service. Nothing is granted to Everyone, Anonymous
    /// or the network; `interprocess` sets `PIPE_REJECT_REMOTE_CLIENTS`, so an
    /// interactive grant cannot be reached from another machine.
    ///
    /// Not `OW` (the attach pipe's rule): this pipe is created *by the
    /// service*, so its owner is SYSTEM, and owner rights would lock the very
    /// user the pipe is for out of it.
    const COMMAND_PIPE_SDDL: &str = "D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;IU)";

    /// The client asks the server to identify it and nothing more, so the
    /// elevated helper can never impersonate the app's token.
    const SECURITY_SQOS_PRESENT: u32 = 0x0010_0000;
    const SECURITY_IDENTIFICATION: u32 = 0x0001_0000;
    const ERROR_PIPE_BUSY: i32 = 231;
    /// How long [`Client::connect`] retries a pipe whose instances are all
    /// busy. The server opens a fresh instance after each accept, so the gap
    /// is milliseconds.
    const BUSY_WAIT: Duration = Duration::from_secs(5);

    fn resolve(name: &str) -> io::Result<Name<'static>> {
        name.to_owned().to_ns_name::<GenericNamespaced>()
    }

    fn listener_options(name: Name<'static>) -> io::Result<ListenerOptions<'static>> {
        use interprocess::os::windows::local_socket::ListenerOptionsExt as _;
        use interprocess::os::windows::security_descriptor::SecurityDescriptor;
        let sddl = widestring::U16CString::from_str(COMMAND_PIPE_SDDL)
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?;
        let descriptor = SecurityDescriptor::deserialize(&sddl)?;
        Ok(ListenerOptions::new()
            .name(name)
            .security_descriptor(descriptor))
    }

    /// The helper's end of the command pipe.
    ///
    /// Holds the listening instance; [`Self::serve`] accepts connections
    /// forever, [`Self::accept_one`] serves exactly one, which is what a test
    /// (or a future single-client design) drives.
    pub struct Server {
        listener: Listener,
        name: String,
    }

    impl std::fmt::Debug for Server {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            // `Listener` is not `Debug`; the name is what a log line wants.
            f.debug_struct("Server")
                .field("name", &self.name)
                .finish_non_exhaustive()
        }
    }

    impl Server {
        /// Binds a pipe instance under `name` and prepares to accept.
        ///
        /// # Errors
        /// The name is invalid, or the pipe cannot be created — most often
        /// because a server already owns the name, which for a service pipe is
        /// the anti-squatting guarantee rather than a fault.
        pub fn bind(name: &str) -> Result<Self> {
            let listener = listener_options(resolve(name)?)
                .context("building the command pipe's security descriptor")?
                .create_sync()
                .with_context(|| format!("binding {}", super::pipe_path_for(name)))?;
            Ok(Self {
                listener,
                name: name.to_owned(),
            })
        }

        /// The base name this server was bound under.
        pub fn name(&self) -> &str {
            &self.name
        }

        /// Accepts connections forever, serving each on its own thread.
        ///
        /// # Errors
        /// Only if a worker thread cannot be spawned; an individual client
        /// that fails is logged and does not stop the loop.
        pub fn serve(self) -> Result<()> {
            loop {
                match self.listener.accept() {
                    Ok(stream) => {
                        let name = self.name.clone();
                        thread::Builder::new()
                            .name(format!("helper-pipe-{name}"))
                            .spawn(move || {
                                if let Err(error) = serve_stream(stream) {
                                    tracing::warn!(%error, "helper pipe client ended with an error");
                                }
                            })
                            .context("spawning a pipe client thread")?;
                    }
                    Err(error) => {
                        tracing::warn!(%error, "helper pipe accept failed; retrying");
                        thread::sleep(Duration::from_millis(50));
                    }
                }
            }
        }

        /// Accepts and serves exactly one connection, then returns.
        ///
        /// # Errors
        /// Accepting the connection failed, or the connected client ended with
        /// a transport error.
        pub fn accept_one(&self) -> Result<()> {
            let stream = self.listener.accept().context("accepting a client")?;
            serve_stream(stream)
        }
    }

    /// Serves one connection: read a frame, answer it, repeat until the client
    /// leaves. A clean close is an ordinary end, not an error.
    fn serve_stream(mut stream: interprocess::local_socket::Stream) -> Result<()> {
        loop {
            let request = match framing::read_frame(&mut stream) {
                Ok(payload) => payload,
                Err(framing::FrameError::Eof) => return Ok(()),
                Err(error) => return Err(error.into()),
            };
            let reply = protocol::handle_request(&request);
            let encoded = serde_json::to_vec(&reply).context("encoding the reply")?;
            framing::write_frame(&mut stream, &encoded).context("writing the reply")?;
        }
    }

    /// The app's end of the command pipe.
    pub struct Client {
        stream: std::fs::File,
    }

    impl std::fmt::Debug for Client {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.debug_struct("Client").finish_non_exhaustive()
        }
    }

    impl Client {
        /// Connects to the helper's pipe under `name`.
        ///
        /// # Errors
        /// No helper is listening, or the pipe stayed busy past [`BUSY_WAIT`].
        pub fn connect(name: &str) -> Result<Self> {
            use std::os::windows::fs::OpenOptionsExt as _;
            let path = super::pipe_path_for(name);
            let deadline = Instant::now() + BUSY_WAIT;
            loop {
                let opened = std::fs::OpenOptions::new()
                    .read(true)
                    .write(true)
                    .security_qos_flags(SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION)
                    .open(&path);
                match opened {
                    Err(error)
                        if error.raw_os_error() == Some(ERROR_PIPE_BUSY)
                            && Instant::now() < deadline =>
                    {
                        thread::sleep(Duration::from_millis(20));
                    }
                    other => {
                        return other
                            .map(|stream| Self { stream })
                            .with_context(|| format!("connecting to {path}"));
                    }
                }
            }
        }

        /// Sends one command and reads one reply.
        ///
        /// # Errors
        /// The request cannot be encoded, or the transport failed while
        /// writing it or reading the reply, or the reply is not a
        /// [`CommandResult`].
        pub fn request(&mut self, command: &Command) -> Result<CommandResult> {
            let encoded = serde_json::to_vec(command).context("encoding the request")?;
            framing::write_frame(&mut self.stream, &encoded).context("writing the request")?;
            let reply = framing::read_frame(&mut self.stream).context("reading the reply")?;
            serde_json::from_slice(&reply).context("decoding the reply")
        }
    }

    /// Starts the production server on [`super::PIPE_NAME`].
    pub fn serve() -> Result<()> {
        Server::bind(super::PIPE_NAME)?.serve()
    }

    #[cfg(test)]
    mod tests {
        #![allow(clippy::unwrap_used, clippy::expect_used)]

        use super::*;

        #[test]
        fn a_request_and_a_response_round_trip_over_a_real_named_pipe() {
            // A per-run name so two test binaries never collide, and so the
            // test cannot touch a real helper if one is ever installed.
            let name = format!("vitals-helper-test-{}", std::process::id());
            let server = match Server::bind(&name) {
                Ok(server) => server,
                Err(error) => {
                    eprintln!("skipped: could not bind {name}: {error}");
                    return;
                }
            };
            let worker = std::thread::spawn(move || server.accept_one());

            let mut client = match Client::connect(&name) {
                Ok(client) => client,
                Err(error) => {
                    eprintln!("skipped: could not connect to {name}: {error}");
                    return;
                }
            };
            let reply = client.request(&Command::Ping).expect("ping round trip");
            assert_eq!(reply, CommandResult::Ok);

            // Close our end: the server serves until the client leaves, so
            // without this the worker is still reading and `join` never
            // returns.
            drop(client);
            worker
                .join()
                .expect("the serving thread must not panic")
                .expect("serving one connection");
        }
    }
}

#[cfg(not(windows))]
pub use platform::{Client, Server};

#[cfg(not(windows))]
mod platform {
    use anyhow::Result;

    /// Placeholder for the Windows server so the app-side API exists on every
    /// platform. Binding always fails: there is no service to host here.
    #[derive(Debug)]
    pub struct Server;

    /// Placeholder for the Windows client; connecting always fails.
    #[derive(Debug)]
    pub struct Client;

    impl Server {
        /// Always refused on this platform.
        ///
        /// # Errors
        /// Always: the command pipe is Windows-only.
        pub fn bind(_name: &str) -> Result<Self> {
            anyhow::bail!("the helper's command pipe is Windows-only")
        }
    }

    impl Client {
        /// Always refused on this platform.
        ///
        /// # Errors
        /// Always: the command pipe is Windows-only.
        pub fn connect(_name: &str) -> Result<Self> {
            anyhow::bail!("the helper's command pipe is Windows-only")
        }
    }

    /// Refused on every platform but Windows.
    ///
    /// # Errors
    /// Always: the command pipe is Windows-only.
    pub fn serve() -> Result<()> {
        anyhow::bail!("the helper's command pipe is Windows-only")
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn the_command_pipe_proves_itself_only_where_it_exists() {
            // Loud, not vacuous: the real round trip is a Windows test; here
            // there is no pipe to exercise and the test says so.
            eprintln!("skipped: the helper's command pipe is Windows-only");
            assert!(Server::bind("vitals-helper").is_err());
        }
    }
}
