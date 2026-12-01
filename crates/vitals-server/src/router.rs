//! The routes, the auth layer, and the server lifecycle.

use std::convert::Infallible;
use std::future::Future as _;
use std::io;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::serve::Listener;
use axum::{Json, Router};
use futures_util::StreamExt as _;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpListener;
use tokio::net::TcpStream;
use tokio::sync::{Semaphore, oneshot, watch};
use tokio_stream::wrappers::BroadcastStream;

use crate::auth::Scope;
use crate::control::{ControlError, ControlRequest};
use crate::mcp;
use crate::prometheus;
use crate::state::ApiState;

/// How many processes appear in `/metrics`.
const PROMETHEUS_TOP_N: usize = 20;

/// `/summary` without `top`: what a watch face or a widget shows.
const SUMMARY_DEFAULT_TOP: usize = 5;
/// The most a `/summary` caller can ask for. Beyond this a client wants the
/// process list, and should open the stream.
const SUMMARY_MAX_TOP: usize = 25;
/// The longest `/history` span: the store's five-minute tier covers a week.
const HISTORY_MAX_SECONDS: u32 = 7 * 24 * 3600;

/// A running server. Dropping it does **not** stop the server — call
/// [`ServeHandle::stop`]. Made explicit because a silent shutdown on drop
/// would make an unrelated refactor kill the phone's connection.
#[derive(Debug)]
pub struct ServeHandle {
    pub addr: SocketAddr,
    stop: Option<oneshot::Sender<()>>,
    /// Flipped to `true` on stop. Graceful shutdown alone waits for
    /// in-flight requests, and a stream is an in-flight request that never
    /// finishes: with only the oneshot, "Stop sharing" left every phone
    /// receiving live frames until it disconnected on its own.
    closing: watch::Sender<bool>,
}

impl ServeHandle {
    /// Asks the server to finish in-flight requests and stop accepting.
    /// Open streams end at once.
    pub fn stop(&mut self) {
        let _ = self.closing.send(true);
        if let Some(tx) = self.stop.take() {
            let _ = tx.send(());
        }
    }
}

/// Binds `0.0.0.0:port` and starts serving on the current tokio runtime.
///
/// Port `0` asks the OS for a free one; the real port is on the returned
/// handle. Binding `0.0.0.0` is what makes this reachable from a phone, and
/// is exactly why the feature is off until the user turns it on.
///
/// # Errors
///
/// Fails if the address is already in use or the OS refuses the bind. On
/// Windows the first bind also raises the firewall prompt; a user who
/// declines it gets a server that starts and is unreachable, which the UI
/// must explain rather than showing a spinner.
pub async fn serve(state: ApiState, port: u16) -> std::io::Result<ServeHandle> {
    serve_on(state, SocketAddr::from(([0, 0, 0, 0], port))).await
}

/// Binds exactly `addr` and starts serving on the current tokio runtime.
///
/// The desktop uses this for its always-on `127.0.0.1` listener, which must
/// never be reachable from the network — binding loopback is the mechanism,
/// not a filter applied afterwards. Port `0` asks the OS for a free one.
///
/// # Errors
///
/// Fails if the address is already in use or the OS refuses the bind.
pub async fn serve_on(state: ApiState, addr: SocketAddr) -> std::io::Result<ServeHandle> {
    let listener = TcpListener::bind(addr).await?;
    let addr = listener.local_addr()?;
    let (stop_tx, stop_rx) = oneshot::channel();
    let (closing, _) = watch::channel(false);

    // The peer address is what `authorise` uses to decide whether the
    // loopback bypass applies, so the connect info must be attached here;
    // without it the extractor fails and every guarded route answers 500.
    let app = router_with_closing(state, closing.subscribe())
        .into_make_service_with_connect_info::<PeerAddr>();
    tokio::spawn(async move {
        // Served through `GuardedListener`, not the bare `TcpListener`, so
        // every accepted socket carries the header-read deadline that a
        // slowloris needs; see `SlowlorisGuard`.
        let served = axum::serve(GuardedListener { inner: listener }, app)
            .with_graceful_shutdown(async {
                let _ = stop_rx.await;
            })
            .await;
        if let Err(error) = served {
            tracing::warn!(%error, "local API server stopped");
        }
    });

    Ok(ServeHandle {
        addr,
        stop: Some(stop_tx),
        closing,
    })
}

// ── Connection admission ───────────────────────────────────────────────

/// How long a client has to send a complete request head.
///
/// axum 0.8 does not expose hyper's `http1_header_read_timeout`: its `serve`
/// builds the connection internally, so the deadline has no public knob and
/// adding `hyper`/`hyper-util` to this crate to reach one is out of
/// proportion to the risk. The equivalent is enforced on the accepted stream
/// instead — a connection that has not sent `\r\n\r\n` within this window is
/// failed, which is the slowloris the setting exists to stop.
const HEAD_READ_TIMEOUT: Duration = Duration::from_secs(5);

/// The TCP listener, wrapping every accepted socket in a [`SlowlorisGuard`].
///
/// Used by [`serve_on`] in place of the bare `TcpListener`, whose `Io` is a
/// plain `TcpStream` with no head deadline.
#[derive(Debug)]
struct GuardedListener {
    inner: TcpListener,
}

impl Listener for GuardedListener {
    type Io = SlowlorisGuard<TcpStream>;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            match self.inner.accept().await {
                Ok((stream, addr)) => {
                    return (SlowlorisGuard::new(stream, HEAD_READ_TIMEOUT), addr);
                }
                // Transient — a peer that vanished mid-handshake, or EMFILE
                // under load. Back off briefly and keep accepting, as axum's
                // own listener does. There is no accept error that should
                // end the server.
                Err(error) => {
                    tracing::warn!(%error, "accept failed; retrying");
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
        }
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        self.inner.local_addr()
    }
}

/// The peer address, as a local type so `ConnectInfo` can be wired for a
/// custom listener.
///
/// axum implements `Connected<IncomingStream<'_, TcpListener>>` for
/// `SocketAddr` only for its own `TcpListener`, and the orphan rule refuses
/// the same impl in this crate (foreign trait, foreign self type). A local
/// newtype is the standard way out: the self type is ours, so the impl is
/// legal, and the extractor reads the same `SocketAddr` underneath.
#[derive(Debug, Clone, Copy)]
pub(crate) struct PeerAddr(pub(crate) SocketAddr);

/// Without this, extracting `ConnectInfo` for a connection this listener
/// produced fails and every guarded route answers 500 — the peer address is
/// what decides the loopback bypass.
impl axum::extract::connect_info::Connected<axum::serve::IncomingStream<'_, GuardedListener>>
    for PeerAddr
{
    fn connect_info(stream: axum::serve::IncomingStream<'_, GuardedListener>) -> Self {
        Self(*stream.remote_addr())
    }
}

/// An accepted connection that must complete its request head before a
/// deadline, or be dropped — a slowloris holds a socket by dribbling a byte
/// at a time and never finishing the head, so no handler ever runs and the
/// in-flight cap never sees it.
///
/// Generic over the IO so a test can drive it with an in-memory stream.
#[derive(Debug)]
struct SlowlorisGuard<S> {
    inner: S,
    /// Armed when the connection is accepted; disarmed once the head is in.
    /// A boxed `Sleep` is `Unpin`, so the guard stays `Unpin` and hyper can
    /// poll it from its own pinned future.
    deadline: Pin<Box<tokio::time::Sleep>>,
    /// Set once `\r\n\r\n` has been seen: stop enforcing.
    head_complete: bool,
    /// How many bytes of the `\r\n\r\n` sequence have matched at the tail of
    /// the stream so far — zero, or 1–3 mid-sequence. A rolling match keeps
    /// the detector allocation-free and correct across read boundaries.
    matched: u8,
}

impl<S> SlowlorisGuard<S> {
    fn new(inner: S, timeout: Duration) -> Self {
        Self {
            inner,
            deadline: Box::pin(tokio::time::sleep(timeout)),
            head_complete: false,
            matched: 0,
        }
    }

    /// Advances the end-of-head detector over `bytes`.
    fn scan(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            self.matched = match (self.matched, byte) {
                // `\r\n\r\n` complete.
                (3, b'\n') => {
                    self.head_complete = true;
                    break;
                }
                // The third byte of the pattern.
                (2, b'\r') => 3,
                // A `\r` starts a fresh candidate in every other state.
                (_, b'\r') => 1,
                (1, b'\n') => 2,
                _ => 0,
            };
        }
    }
}

impl<S: AsyncRead + Unpin> AsyncRead for SlowlorisGuard<S> {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        if !this.head_complete {
            // Poll the timer on every read, even one with no data: a client
            // sending nothing leaves the socket read `Pending` forever, so a
            // clock check reached only when bytes arrive would never fire.
            if this.deadline.as_mut().poll(cx).is_ready() {
                return Poll::Ready(Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    "the request head did not arrive within the header read timeout",
                )));
            }
        }
        let before = buf.filled().len();
        let poll = Pin::new(&mut this.inner).poll_read(cx, buf);
        if poll.is_ready() && !this.head_complete {
            let filled = buf.filled();
            this.scan(&filled[before..]);
        }
        poll
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for SlowlorisGuard<S> {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.get_mut().inner).poll_write(cx, buf)
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_shutdown(cx)
    }

    fn is_write_vectored(&self) -> bool {
        self.inner.is_write_vectored()
    }

    fn poll_write_vectored(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[std::io::IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.get_mut().inner).poll_write_vectored(cx, bufs)
    }
}

/// Builds the router. Public so tests can drive it without a socket.
pub fn router(state: ApiState) -> Router {
    let (closing, rx) = watch::channel(false);
    // Kept alive for as long as the router: dropping the sender would flip
    // every receiver to "changed" and end streams immediately.
    std::mem::forget(closing);
    router_with_closing(state, rx)
}

/// Every stream handler watches `closing`; `true` ends it.
fn router_with_closing(state: ApiState, closing: watch::Receiver<bool>) -> Router {
    // `/health` is deliberately outside the auth layer: a client needs to be
    // able to tell "wrong address" from "wrong token", and it exposes only
    // the version and the fact that something is listening.
    //
    // `/pair` is public for the same kind of reason: it is how a caller
    // without a token gets one. Its own budget (one code, five guesses, five
    // minutes) is the protection, not the bearer layer — which is exactly why
    // a web page must not be able to spend that budget: see `pair_guard`.
    //
    // One `.route(path, method(handler))` per line: the OpenAPI drift test
    // reads the routes from this text, so the guard goes on as a layer of
    // its own router rather than inline.
    let pairing = Router::new()
        .route("/api/v1/pair", axum::routing::post(pair))
        .route_layer(middleware::from_fn(pair_guard));
    let public = Router::new()
        .route("/api/v1/health", get(health))
        .merge(pairing);

    let guarded = Router::new()
        .route("/api/v1/snapshot", get(snapshot))
        .route("/api/v1/summary", get(summary))
        .route("/api/v1/history", get(history))
        .route("/api/v1/sensors", get(sensors))
        .route("/api/v1/connectivity", get(connectivity))
        .route("/api/v1/stream", get(stream))
        .route("/api/v1/ws", get(websocket))
        .route("/api/v1/host", get(host))
        .route("/api/v1/alerts", get(alerts))
        .route("/api/v1/control", axum::routing::post(control))
        .route("/api/v1/agents", get(agents))
        .route("/api/v1/agents/actions", axum::routing::post(agents_action))
        .route("/api/v1/agents/fleet", get(agents_fleet))
        // The read-only MCP server the desktop and the CLI also serve on
        // stdio. Behind the same auth layer, and refused without a token
        // even on loopback: see `mcp.rs` for why.
        .route("/mcp", axum::routing::post(mcp::mcp))
        .route("/metrics", get(metrics))
        .route_layer(middleware::from_fn_with_state(state.clone(), authorise))
        .layer(axum::Extension(Closing(closing)));

    public
        .merge(guarded)
        .fallback(assets)
        .layer(axum::extract::DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(middleware::from_fn_with_state(
            Arc::new(Semaphore::new(MAX_IN_FLIGHT)),
            bounded,
        ))
        .layer(middleware::map_response(security_headers))
        .with_state(state)
}

/// Requests whose handler may be running at once. Generous for a handful of
/// phones and a CLI; small enough that a flood from one LAN host cannot
/// queue unbounded `spawn_blocking` work (history reads SQLite, sensors ask
/// WMI) on the machine being monitored.
const MAX_IN_FLIGHT: usize = 64;

/// How long a handler may take to produce its response head. Streams are not
/// cut off by this: SSE and `WebSocket` answer at once and then keep the
/// connection; only the time until the first byte is bounded. Fifteen
/// seconds covers a cold WMI sensor read with room to spare.
const HANDLER_DEADLINE: Duration = Duration::from_secs(15);

/// Applies [`MAX_IN_FLIGHT`] and [`HANDLER_DEADLINE`].
///
/// Refuses rather than queues when full: a queue is just a slower way to run
/// out of memory, and a client that gets 503 can back off and retry.
async fn bounded(State(gate): State<Arc<Semaphore>>, request: Request, next: Next) -> Response {
    let Ok(_permit) = gate.try_acquire() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::RETRY_AFTER, HeaderValue::from_static("1"))],
            Json(ApiError {
                error: "too many requests in flight".to_owned(),
            }),
        )
            .into_response();
    };
    match tokio::time::timeout(HANDLER_DEADLINE, next.run(request)).await {
        Ok(response) => response,
        Err(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ApiError {
                error: "the request took too long".to_owned(),
            }),
        )
            .into_response(),
    }
}

/// The largest request body accepted. `/control` and `/agents/actions` are
/// the routes with a body and their largest request (an action with a
/// reason) is well under 1 KiB; axum's 2 MB default was three orders of
/// magnitude of free memory for an authenticated caller.
const MAX_BODY_BYTES: usize = 16 * 1024;

/// The largest `WebSocket` message accepted from a client. Clients send only
/// control requests; frames go the other way.
pub const MAX_WS_MESSAGE_BYTES: usize = 16 * 1024;

/// Headers every response carries, errors included.
///
/// The phone page keeps its token in `localStorage`, so a script injected
/// into `http://<ip>:7331` would own the token: the CSP allows only this
/// origin's own scripts. `connect-src` cannot be `'self'`: one phone page
/// monitors several paired PCs, each at its own LAN address, and a CSP has
/// no way to say "private addresses only". `frame-ancestors 'none'` stops a
/// page elsewhere on the LAN framing the two-tap control confirmation.
/// `no-store` keeps process lists out of the browser's disk cache.
async fn security_headers(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
             img-src 'self' data: blob:; connect-src 'self' http: ws:; frame-ancestors 'none'; \
             base-uri 'none'; form-action 'none'; object-src 'none'",
        ),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    response
}

/// The server's stop signal, shared by every connection.
#[derive(Debug, Clone)]
struct Closing(watch::Receiver<bool>);

impl Closing {
    /// Resolves when the server is stopping. Never, if it is not.
    async fn closed(mut self) {
        // `wait_for` returns Err only when the sender is gone, which for a
        // served router means the server task ended — also a reason to stop.
        let _ = self.0.wait_for(|closing| *closing).await;
    }
}

// ── Auth ───────────────────────────────────────────────────────────────

/// The scope a request was granted, attached to the request extensions,
/// together with the token it was granted for.
///
/// The token is kept so a **stream** can re-check it on every frame. Auth
/// runs once, at the handshake; without this, a phone whose pairing the user
/// revoked kept receiving frames — every process name on the machine —
/// until it happened to disconnect. `None` is the loopback bypass, which
/// has nothing to revoke.
#[derive(Debug, Clone)]
pub(crate) struct Granted {
    scope: Scope,
    token: Option<String>,
}

impl Granted {
    /// Whether the credential this request was granted on is still valid.
    fn still_valid(&self, state: &ApiState) -> bool {
        match &self.token {
            None => true,
            Some(token) => state.tokens.read().scope_for(token).is_some(),
        }
    }

    /// Whether the request presented a token, rather than riding the
    /// tokenless loopback grant.
    ///
    /// The AI page's data needs one (ENG2, S21-04). Loopback TCP is shared
    /// by every account on the PC, and an `AgentsSnapshot` is this user's
    /// session titles, working directories and command lines: the tokenless
    /// grant exists so `vitals ps` works without pairing, and no local tool
    /// reads agents through it. Another account on the machine would.
    pub(crate) const fn has_token(&self) -> bool {
        self.token.is_some()
    }
}

/// Rejects anything without a valid bearer token, unless the caller is on the
/// loopback interface and the host has opted into [`ApiState::loopback_scope`].
/// A valid token is honoured first, also on loopback, so a paired token's
/// own scope applies there (the AI page needs one: `Granted::has_token`); a
/// missing or wrong token falls back to the tokenless grant.
///
/// Accepts the token in `Authorization: Bearer …` or, for `EventSource` and
/// `WebSocket` — neither of which can set headers in a browser — in a `token`
/// query parameter. That is a real trade: a query string can land in a log.
/// The server writes no access log, and the alternative is that the phone
/// cannot stream at all.
///
/// The query string is honoured **only on the two stream routes**
/// ([`stream`] and [`websocket`]). A plain REST call can set an
/// `Authorization` header, so it must: allowing the weaker form everywhere
/// widened the log/history footprint of every token for no capability.
///
/// The loopback decision is made on the **peer** address of the connection,
/// never on which listener accepted it: a `0.0.0.0` listener receives
/// loopback connections too, and a `127.0.0.1` listener cannot receive any
/// other kind. Reading the peer is therefore both necessary and sufficient.
async fn authorise(State(state): State<ApiState>, request: Request, next: Next) -> Response {
    let peer = request
        .extensions()
        .get::<ConnectInfo<PeerAddr>>()
        .map(|ConnectInfo(addr)| addr.0);
    let presented = bearer(&request).or_else(|| {
        if accepts_query_token(&request) {
            query_token(&request)
        } else {
            None
        }
    });
    // A valid token wins over the bypass: it can carry what the tokenless
    // grant does not (control, the AI page), and it stays revocable.
    let by_token = presented
        .as_deref()
        .and_then(|t| state.tokens.read().scope_for(t));
    if let (Some(scope), Some(token)) = (by_token, presented.clone()) {
        let mut request = request;
        request.extensions_mut().insert(Granted {
            scope,
            token: Some(token),
        });
        return next.run(request).await;
    }
    if let Some(scope) = loopback_grant(&state, peer).filter(|_| is_local_caller(&request)) {
        let mut request = request;
        request
            .extensions_mut()
            .insert(Granted { scope, token: None });
        return next.run(request).await;
    }

    // Missing and wrong tokens get deliberately identical answers: telling
    // a caller that a token exists but is wrong is a free oracle.
    unauthorised("a bearer token is required")
}

/// Whether this route may take the token from the query string.
///
/// Exactly the browser streaming APIs: `EventSource` and `WebSocket` cannot
/// set an `Authorization` header. Every other route has a header-capable
/// client, so it does not get the weaker channel.
fn accepts_query_token(request: &Request) -> bool {
    matches!(request.uri().path(), "/api/v1/stream" | "/api/v1/ws")
}

/// The scope a tokenless caller at `peer` is granted, if any.
///
/// A missing peer (the router driven without a socket, as in unit tests)
/// is treated as remote: failing closed is the only safe default for an
/// auth bypass.
fn loopback_grant(state: &ApiState, peer: Option<SocketAddr>) -> Option<Scope> {
    let scope = state.loopback_scope?;
    peer.filter(|addr| addr.ip().is_loopback()).map(|_| scope)
}

/// Refuses a pairing attempt that a web page made through the loopback
/// interface.
///
/// `/pair` needs no token, and the desktop's `127.0.0.1:7330` listener is
/// reachable by every page the user has open: a cross-origin "simple" POST
/// needs no preflight, and DNS rebinding lets a page read the answer. A page
/// could therefore spend the five guesses and burn the code on the TV's
/// screen, or — while a code is showing — guess it. Nothing legitimate pairs
/// over loopback with a browser: the TV and the phone reach the LAN address.
///
/// The same test as the auth bypass ([`is_local_caller`]) — no `Origin`,
/// loopback `Host` — applied only to loopback peers, so the TV's own web
/// app (which does send an `Origin`) keeps working over the network. The
/// check runs before the body is read: an unauthorised caller learns nothing
/// about the body's shape and spends no attempt.
async fn pair_guard(request: Request, next: Next) -> Response {
    let peer = request
        .extensions()
        .get::<ConnectInfo<PeerAddr>>()
        .map(|ConnectInfo(addr)| addr.0);
    let from_loopback = peer.is_some_and(|addr| addr.ip().is_loopback());
    if from_loopback && !is_local_caller(&request) {
        return (
            StatusCode::FORBIDDEN,
            Json(ApiError {
                error: PAIR_REFUSED.to_owned(),
            }),
        )
            .into_response();
    }
    next.run(request).await
}

/// Whether a loopback request came from a local program rather than from a
/// web page the user happens to have open.
///
/// The loopback peer check alone proved nothing about *who* is calling: a
/// browser runs on this machine, so any page can open
/// `ws://127.0.0.1:7330/api/v1/ws` — `WebSocket`s are exempt from CORS — and
/// would have been granted control with no token, able to read every
/// process and end any of them. Two things tell a page apart:
///
/// - **`Origin`.** Browsers always send it on a `WebSocket` handshake and on
///   a cross-origin `fetch`, and a page cannot suppress it. The CLI and
///   scripts send none. Any `Origin` at all is refused: the desktop webview
///   talks to the backend over Tauri IPC, never over this socket, so no
///   legitimate caller of the bypass has one.
/// - **`Host`.** DNS rebinding points an attacker's name at 127.0.0.1, so
///   the request arrives from loopback carrying `Host: evil.example`. Only
///   a loopback host is accepted.
///
/// A refused request is not rejected here — it falls through to the token
/// check like a remote caller, so a page holding a real token (the paired
/// phone's PWA is served from this same server) still works.
fn is_local_caller(request: &Request) -> bool {
    if request.headers().contains_key(header::ORIGIN) {
        return false;
    }
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .or_else(|| request.uri().host());
    host.is_some_and(is_loopback_host)
}

/// `127.0.0.1`, `[::1]` or `localhost`, with or without a port.
fn is_loopback_host(host: &str) -> bool {
    let name = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next().unwrap_or_default()
    } else {
        host.rsplit_once(':').map_or(host, |(name, _)| name)
    };
    name.eq_ignore_ascii_case("localhost")
        || name
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

fn bearer(request: &Request) -> Option<String> {
    request
        .headers()
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(str::to_owned)
}

fn query_token(request: &Request) -> Option<String> {
    let query = request.uri().query()?;
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == "token").then(|| value.to_owned())
    })
}

fn unauthorised(message: &str) -> Response {
    (
        StatusCode::UNAUTHORIZED,
        [(
            header::WWW_AUTHENTICATE,
            HeaderValue::from_static("Bearer realm=\"vitals\""),
        )],
        Json(ApiError {
            error: message.to_owned(),
        }),
    )
        .into_response()
}

#[derive(Debug, Serialize)]
struct ApiError {
    error: String,
}

// ── Handlers ───────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Health {
    ok: bool,
    version: String,
    /// So a client can refuse to parse a frame shape it does not know.
    model_version: u32,
}

async fn health(State(state): State<ApiState>) -> Json<Health> {
    Json(Health {
        ok: true,
        version: state.version.clone(),
        model_version: vitals_core::MODEL_VERSION,
    })
}

/// The most recent frame.
///
/// `204 No Content` before the first tick, rather than an empty object: a
/// client can tell "not sampling yet" from "sampling, everything is zero".
async fn snapshot(State(state): State<ApiState>) -> Response {
    // The keyframe, not the last frame: a one-shot caller asking "what is
    // running" must get the whole list, not the handful of processes that
    // happened to change since the previous tick.
    match state.frames.initial() {
        Some(frame) => Json(&*frame).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    }
}

/// Alerts currently raised, most serious first. An empty array is the
/// healthy answer, not 204: "nothing wrong" is a value.
async fn alerts(State(state): State<ApiState>) -> Response {
    Json((state.alerts)()).into_response()
}

async fn host(State(state): State<ApiState>) -> Response {
    match (state.host)() {
        Some(info) => Json(info).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    }
}

#[derive(Debug, Deserialize)]
struct SummaryQuery {
    top: Option<usize>,
}

/// The machine now plus its busiest processes: about 3 KB against a
/// keyframe's 250 KB. For the watch, widgets and tiles (ADR-0033).
///
/// `top` is clamped, not rejected: a widget asking for 50 gets 25 and
/// renders, where a 422 would leave a blank tile on someone's home screen.
async fn summary(State(state): State<ApiState>, Query(q): Query<SummaryQuery>) -> Response {
    let top = q.top.unwrap_or(SUMMARY_DEFAULT_TOP).min(SUMMARY_MAX_TOP);
    match state.frames.summary(top) {
        Some(summary) => Json(summary).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    }
}

#[derive(Debug, Deserialize)]
struct HistoryQuery {
    seconds: Option<u32>,
}

/// Machine-wide samples for the last `seconds` (default an hour, at most a
/// week), at whatever resolution the store keeps for that span.
///
/// Off the async runtime: the desktop's provider opens SQLite and reads a
/// few thousand rows, which would stall every stream on that worker.
async fn history(State(state): State<ApiState>, Query(q): Query<HistoryQuery>) -> Response {
    let seconds = q.seconds.unwrap_or(3600).clamp(60, HISTORY_MAX_SECONDS);
    let provider = Arc::clone(&state.history);
    match tokio::task::spawn_blocking(move || provider(seconds)).await {
        Ok(rows) => Json(rows).into_response(),
        Err(error) => {
            tracing::warn!(%error, "history provider panicked");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// "Is it the PC, the router or the internet?" — run when a client asks.
///
/// Read scope, not control: it measures this machine's own link and changes
/// nothing, and a phone that can see the numbers is exactly the point. Read
/// scope also means it is subject to the same token rules as everything else
/// on this router. Off the reactor, because on a dead network the probe waits
/// out four timeouts per target.
async fn connectivity(State(state): State<ApiState>) -> Response {
    state.frames.touch();
    let probe = Arc::clone(&state.connectivity);
    match tokio::task::spawn_blocking(move || probe()).await {
        Ok(report) => Json(report).into_response(),
        Err(error) => {
            tracing::warn!(%error, "the connectivity probe panicked");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// Every sensor reading the host can make. An empty list means none are
/// measurable on this machine, never "all zero".
async fn sensors(State(state): State<ApiState>) -> Response {
    state.frames.touch();
    let provider = Arc::clone(&state.sensors);
    match tokio::task::spawn_blocking(move || provider()).await {
        Ok(lines) => Json(lines).into_response(),
        Err(error) => {
            tracing::warn!(%error, "sensor provider panicked");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn metrics(
    State(state): State<ApiState>,
    axum::Extension(granted): axum::Extension<Granted>,
) -> Response {
    // System-wide numbers from the newest frame (a delta still carries the
    // full `system` tree), but the process list from the last keyframe:
    // ranking "top processes" from a delta would rank whichever happened to
    // change, not whichever is busiest.
    let Some(frame) = state.frames.latest() else {
        return StatusCode::NO_CONTENT.into_response();
    };
    let system = match &frame.payload {
        vitals_core::sample::FramePayload::Keyframe { system, .. }
        | vitals_core::sample::FramePayload::Delta { system, .. } => system,
    };
    let keyframe = state.frames.initial();
    let processes = match keyframe.as_deref().map(|f| &f.payload) {
        Some(vitals_core::sample::FramePayload::Keyframe { processes, .. }) => processes.as_slice(),
        _ => [].as_slice(),
    };
    let mut body = prometheus::render(system, processes, PROMETHEUS_TOP_N);
    // A host without an AI page contributes no agent series at all: absent,
    // not zero (see `prometheus::render_agents`). Nor does a tokenless
    // loopback scrape: the series carry resource and client names
    // (`Granted::has_token`).
    if let Some(provider) = state.agents.clone().filter(|_| granted.has_token()) {
        match tokio::task::spawn_blocking(move || provider.snapshot()).await {
            Ok(snapshot) => body.push_str(&prometheus::render_agents(&snapshot)),
            Err(error) => tracing::warn!(%error, "agents provider panicked"),
        }
    }

    (
        [(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
        )],
        body,
    )
        .into_response()
}

/// The AI page's snapshot (ADR-0039), redacted: home directories become
/// `~` and anything that looks like a credential is hidden, on every field
/// except the identifiers an action needs (see [`crate::agents`]).
///
/// `404` when the host offers no AI page, so a client can tell "not here"
/// from "nothing running", which is an empty snapshot.
///
/// `403` without a token, before the host is asked anything: the tokenless
/// loopback grant does not cover this route (`Granted::has_token`).
async fn agents(
    State(state): State<ApiState>,
    axum::Extension(granted): axum::Extension<Granted>,
) -> Response {
    if !granted.has_token() {
        return agents_need_a_token();
    }
    let Some(provider) = state.agents.clone() else {
        return agents_not_offered();
    };
    match tokio::task::spawn_blocking(move || provider.snapshot()).await {
        Ok(snapshot) => Json(crate::agents::redact_snapshot(&snapshot)).into_response(),
        Err(error) => {
            tracing::warn!(%error, "agents provider panicked");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// Runs an agentq action (freeze, clear, break, note, unlease, kill a job).
///
/// The same order as [`control`], for the same reason: the scope is checked
/// on raw `Bytes` before the body is parsed, so a read-only token gets 403
/// for a malformed request and a well-formed one alike and cannot map the
/// schema from the difference. Only then is the host asked whether it has
/// an AI page at all.
async fn agents_action(
    State(state): State<ApiState>,
    axum::Extension(granted): axum::Extension<Granted>,
    body: axum::body::Bytes,
) -> Response {
    if !granted.has_token() {
        return agents_need_a_token();
    }
    if !granted.scope.allows_control() {
        return (StatusCode::FORBIDDEN, Json(ControlError::Forbidden)).into_response();
    }
    let Some(provider) = state.agents.clone() else {
        return agents_not_offered();
    };
    let action = match serde_json::from_slice::<vitals_core::agents::AgentqAction>(&body) {
        Ok(action) => action,
        Err(error) => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(ApiError {
                    error: format!("could not read the action: {error}"),
                }),
            )
                .into_response();
        }
    };
    match tokio::task::spawn_blocking(move || provider.act(action)).await {
        Ok(Ok(outcome)) => Json(crate::agents::redact_outcome(outcome)).into_response(),
        Ok(Err(crate::agents::ActionError::Invalid(message))) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(ApiError {
                error: crate::agents::redact_text(&message),
            }),
        )
            .into_response(),
        Ok(Err(crate::agents::ActionError::Unavailable(message))) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ApiError {
                error: crate::agents::redact_text(&message),
            }),
        )
            .into_response(),
        Err(error) => {
            tracing::warn!(%error, "agents action panicked");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

fn agents_not_offered() -> Response {
    (
        StatusCode::NOT_FOUND,
        Json(ApiError {
            error: "this server does not offer the AI page".to_owned(),
        }),
    )
        .into_response()
}

/// The fleet-stop latch and the recent recorded stops, for a client that is
/// not the desktop (the phone, the hub).
///
/// Read scope: a paired device may see whether the fleet has been told to stop
/// and what the last stops did, and nothing here can arm or clear the latch —
/// that stays a control action on the AI page. `available: false` is the
/// honest answer on a machine that keeps no agentq state, never an `armed:
/// false` that reads like "the fleet is running".
///
/// Only a host that offers the AI page answers; anything else is 404, exactly
/// as `/api/v1/agents`. Reads `agentq status -All` and measures every chat, so
/// it runs on the blocking pool.
async fn agents_fleet(State(state): State<ApiState>) -> Response {
    let Some(provider) = state.agents.clone() else {
        return agents_not_offered();
    };
    match tokio::task::spawn_blocking(move || provider.fleet()).await {
        Ok(view) => Json(view).into_response(),
        Err(error) => {
            tracing::warn!(%error, "fleet provider panicked");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

fn agents_need_a_token() -> Response {
    (
        StatusCode::FORBIDDEN,
        Json(ApiError {
            error: "the AI page needs a paired token, also on loopback".to_owned(),
        }),
    )
        .into_response()
}

/// Frames as server-sent events.
async fn stream(
    State(state): State<ApiState>,
    axum::Extension(granted): axum::Extension<Granted>,
    axum::Extension(closing): axum::Extension<Closing>,
) -> Response {
    let initial = state.frames.initial();
    let live = BroadcastStream::new(state.frames.subscribe());

    // Send whatever we already have first, so a client that connects between
    // ticks renders immediately instead of showing a spinner for up to two
    // seconds.
    let head = futures_util::stream::iter(initial.into_iter().map(Ok));
    let frames = state.frames.clone();
    let tail = live.filter_map(move |received| {
        let frames = frames.clone();
        async move {
            match received {
                Ok(frame) => Some(Ok::<_, Infallible>(frame)),
                // Lagged: frames were dropped for this client. The next one it
                // would get is a delta against a frame it never saw, and a
                // delta on top of a missed delta is a process table that
                // never self-corrects (exited processes linger, new ones are
                // missing) until the sampler's own keyframe up to thirty
                // seconds later. Hand it the complete present instead.
                Err(_) => frames.initial().map(Ok),
            }
        }
    });

    // Revoked token: end the stream at the next frame. Checked per frame
    // rather than per tick of a timer so an idle server costs nothing.
    let revoked_state = state.clone();
    let live_while_valid = head
        .chain(tail)
        .take_while(move |_| futures_util::future::ready(granted.still_valid(&revoked_state)));
    // Server stopping: end the stream now, not at the next frame.
    let until_closed = live_while_valid.take_until(closing.closed());

    let events = until_closed.map(|frame: Result<_, Infallible>| {
        let frame = frame.unwrap_or_else(|never| match never {});
        Event::default()
            .json_data(&*frame)
            .unwrap_or_else(|_| Event::default().comment("unserialisable frame"))
    });

    let events = events.map(Ok::<_, Infallible>);

    (
        // Proxies buffer SSE by default. Irrelevant on a LAN, harmless to set,
        // and it saves a confusing report the first time someone runs this
        // behind one.
        [(
            header::HeaderName::from_static("x-accel-buffering"),
            HeaderValue::from_static("no"),
        )],
        Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))),
    )
        .into_response()
}

async fn websocket(
    ws: WebSocketUpgrade,
    State(state): State<ApiState>,
    axum::Extension(granted): axum::Extension<Granted>,
    axum::Extension(closing): axum::Extension<Closing>,
) -> Response {
    ws.max_message_size(MAX_WS_MESSAGE_BYTES)
        .max_frame_size(MAX_WS_MESSAGE_BYTES)
        .on_upgrade(move |socket| pump(socket, state, granted, closing))
}

/// Frames out, control commands in.
async fn pump(mut socket: WebSocket, state: ApiState, granted: Granted, closing: Closing) {
    let mut rx = state.frames.subscribe();
    let scope = granted.scope;
    let closed = closing.closed();
    let mut closed = std::pin::pin!(closed);

    if let Some(frame) = state.frames.initial()
        && send_frame(&mut socket, &frame).await.is_err()
    {
        return;
    }

    loop {
        tokio::select! {
            () = &mut closed => {
                let _ = socket.send(Message::Close(None)).await;
                return;
            }
            received = rx.recv() => match received {
                Ok(frame) => {
                    if !granted.still_valid(&state) {
                        let _ = socket.send(Message::Close(None)).await;
                        return;
                    }
                    if send_frame(&mut socket, &frame).await.is_err() {
                        return;
                    }
                }
                // Same reasoning as the SSE path: a resync keyframe, not a skip.
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    if let Some(frame) = state.frames.initial()
                        && send_frame(&mut socket, &frame).await.is_err()
                    {
                        return;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
            },
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    if !granted.still_valid(&state) {
                        let _ = socket.send(Message::Close(None)).await;
                        return;
                    }
                    let reply = handle_control(&state, scope, &text);
                    if socket.send(Message::Text(reply.into())).await.is_err() {
                        return;
                    }
                }
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                Some(Ok(_)) => {}
            },
        }
    }
}

async fn send_frame(
    socket: &mut WebSocket,
    frame: &vitals_core::sample::Frame,
) -> Result<(), axum::Error> {
    match serde_json::to_string(frame) {
        Ok(text) => socket.send(Message::Text(text.into())).await,
        // A frame that will not serialise is a bug on our side, not a reason
        // to drop the client's connection.
        Err(error) => {
            tracing::warn!(%error, "frame did not serialise for a websocket client");
            Ok(())
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ControlReply {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<ControlError>,
}

fn handle_control(state: &ApiState, scope: Scope, text: &str) -> String {
    // Scope first, as in `control`: a read-only client is refused before the
    // message is parsed, so it cannot map the request schema by watching
    // parse errors change into "forbidden".
    if !scope.allows_control() {
        let reply = ControlReply {
            ok: false,
            error: Some(ControlError::Forbidden),
        };
        return serde_json::to_string(&reply).unwrap_or_else(|_| r#"{"ok":false}"#.to_owned());
    }
    let reply = match serde_json::from_str::<ControlRequest>(text) {
        Err(error) => ControlReply {
            ok: false,
            error: Some(ControlError::Unsupported {
                message: format!("could not read the request: {error}"),
            }),
        },
        Ok(request) => match state.controller.apply(request) {
            Ok(()) => ControlReply {
                ok: true,
                error: None,
            },
            Err(error) => ControlReply {
                ok: false,
                error: Some(error),
            },
        },
    };
    serde_json::to_string(&reply).unwrap_or_else(|_| r#"{"ok":false}"#.to_owned())
}

/// The same control surface over plain HTTP, for clients that do not want a
/// socket (a shell script with curl, Home Assistant).
///
/// Takes the body as raw `Bytes` and parses it by hand so the **scope check
/// happens first**. With `Json<ControlRequest>` as an extractor, axum rejects
/// a malformed body with 422 before the handler runs, so a read-only client
/// with a slightly wrong request learns nothing about why it is refused —
/// and a correct one gets 403. Authorisation before validation is also the
/// safer order: an unauthorised caller should not be able to probe the
/// schema.
async fn control(
    State(state): State<ApiState>,
    axum::Extension(granted): axum::Extension<Granted>,
    body: axum::body::Bytes,
) -> Response {
    if !granted.scope.allows_control() {
        return (StatusCode::FORBIDDEN, Json(ControlError::Forbidden)).into_response();
    }

    let request = match serde_json::from_slice::<ControlRequest>(&body) {
        Ok(request) => request,
        Err(error) => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(ControlError::Unsupported {
                    message: format!("could not read the request: {error}"),
                }),
            )
                .into_response();
        }
    };

    match state.controller.apply(request) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(error) => {
            let status = match error {
                ControlError::Forbidden | ControlError::AccessDenied => StatusCode::FORBIDDEN,
                ControlError::NotFound => StatusCode::NOT_FOUND,
                ControlError::Unsupported { .. } => StatusCode::NOT_IMPLEMENTED,
                ControlError::Internal { .. } => StatusCode::INTERNAL_SERVER_ERROR,
            };
            (status, Json(error)).into_response()
        }
    }
}

#[derive(Debug, Deserialize)]
struct PairBody {
    code: String,
    #[serde(default)]
    label: Option<String>,
}

#[derive(Serialize)]
struct PairReply {
    token: String,
    scope: Scope,
}

/// The one body every refused redemption gets. A constant, so "no code",
/// "expired", "wrong" and "burnt" cannot drift apart and become an oracle.
const PAIR_REFUSED: &str = "invalid pairing code";

/// Exchanges a six-digit code for a bearer token (see [`crate::pairing`]).
///
/// The body is parsed by hand from `Bytes`, as in [`control`], so the order
/// of checks is ours: "does this host pair at all" first, then "is this a
/// code" — a malformed body is a 400 and spends none of the five attempts —
/// and only then the guess itself.
async fn pair(State(state): State<ApiState>, body: axum::body::Bytes) -> Response {
    let Some(desk) = state.pairing.as_ref() else {
        return (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                error: "this server does not offer pairing codes".to_owned(),
            }),
        )
            .into_response();
    };

    let request = match serde_json::from_slice::<PairBody>(&body) {
        Ok(request) if crate::pairing::is_well_formed(&request.code) => request,
        Ok(_) => return bad_request("code must be exactly six digits"),
        Err(_) => return bad_request("expected {\"code\": \"123456\"}"),
    };

    match desk.redeem(&request.code, request.label.as_deref(), &state.tokens) {
        Ok(redeemed) => Json(PairReply {
            token: redeemed.secret,
            scope: redeemed.scope,
        })
        .into_response(),
        Err(crate::pairing::Refused) => (
            StatusCode::FORBIDDEN,
            Json(ApiError {
                error: PAIR_REFUSED.to_owned(),
            }),
        )
            .into_response(),
    }
}

fn bad_request(message: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(ApiError {
            error: message.to_owned(),
        }),
    )
        .into_response()
}

#[derive(Debug, Deserialize)]
struct AssetQuery {
    #[allow(dead_code)]
    token: Option<String>,
}

/// Whether `path` belongs to a machine surface rather than the web app: the
/// HTTP API under `/api`, the Prometheus scrape at `/metrics`, and the MCP
/// server at `/mcp`. The single-page-app fallback must not answer these —
/// see [`assets`].
///
/// Matched as the path itself or a child of it, never as a bare string
/// prefix, so `/apiary` and `/metrics.json` stay web-app paths.
fn is_machine_surface(path: &str) -> bool {
    ["/api", "/metrics", "/mcp"].iter().any(|base| {
        path.strip_prefix(base)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    })
}

/// Whether a path names a file, as opposed to a route a single-page app
/// renders itself. `/mobile.html` is a file; `/some/deep/link` is not.
///
/// Public because the desktop's asset resolver has to make the same call for a
/// different reason: Tauri answers a key it does not hold with its
/// single-page fallback, which is the *desktop's* `index.html`, so a phone
/// deep-linking a route would be handed the desktop application. One
/// definition, used by both, is the only way the two cannot disagree about
/// what a route is.
#[must_use]
pub fn is_file_path(path: &str) -> bool {
    path.rsplit('/')
        .next()
        .is_some_and(|segment| segment.contains('.'))
}

/// The router's fallback: any path that matched no route.
///
/// A single-page app must answer a deep link with its shell, so a path that
/// is not an API falls through to the bundled web app. The API and the other
/// machine surfaces are not the web app, and answering them with the shell
/// and `200` is a lie with three costs, all measured on a real 1.3.0 install
/// on 2026-11-19: a client that mistyped an endpoint (`POST
/// /api/v1/processes/control`, which is not a route) was told it succeeded;
/// the shell's HTML went out as `application/octet-stream`; and a route probe
/// got a false positive, which produced a "a read-scope token reached the
/// control route" conclusion that the real `/api/v1/control` disproved.
///
/// Unauthenticated on purpose: these are the same static files anyone could
/// take from the installer, and the page cannot show anything until it has a
/// token to call the API with. Requiring auth here would mean the browser
/// prompting before the page that reads the token from the fragment has even
/// loaded.
async fn assets(
    State(state): State<ApiState>,
    Query(_q): Query<AssetQuery>,
    request: Request,
) -> Response {
    let path = request.uri().path();

    // A machine surface is not the web app: an unmatched path under one is a
    // `404` in the same `ApiError` shape every other refusal uses, not the
    // shell. The security-header layer wraps it like any other response.
    if is_machine_surface(path) {
        return (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                error: "no such endpoint".to_owned(),
            }),
        )
            .into_response();
    }

    let Some(assets) = state.assets.as_ref() else {
        return (
            StatusCode::NOT_FOUND,
            "no web app is bundled with this server",
        )
            .into_response();
    };

    let candidate = if path == "/" { "/mobile.html" } else { path };

    // `..` cannot escape: the resolver is given a path and returns bytes it
    // already holds, but a caller may back it with a directory, so refuse
    // traversal here rather than trusting every future implementation.
    if candidate.contains("..") {
        return StatusCode::BAD_REQUEST.into_response();
    }

    match assets(candidate.trim_start_matches('/')) {
        Some((bytes, mime)) => {
            // A path with no file extension is a deep link: the resolver had
            // no such file and returned the shell, but it named the type
            // after the requested path, which has none — so the shell's HTML
            // went out as `application/octet-stream` (measured 2026-11-19).
            // Label it as what it is. A path with an extension keeps the
            // resolver's type, and a `.html` path was already correct.
            let mime = if is_file_path(candidate) {
                mime
            } else {
                "text/html; charset=utf-8"
            };
            (
                [(header::CONTENT_TYPE, HeaderValue::from_static(mime))],
                bytes,
            )
                .into_response()
        }
        None => (StatusCode::NOT_FOUND, "not found").into_response(),
    }
}

/// Guesses a content type from an extension.
///
/// A short table rather than a crate: the server only ever hands back files
/// this project built, and the set of extensions is fixed.
#[must_use]
pub fn mime_for(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, ext)| ext) {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json" | "webmanifest") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        Some("ico") => "image/x-icon",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use std::net::SocketAddr;
    use std::sync::Arc;
    use std::time::Duration;

    use super::{SlowlorisGuard, handle_control, loopback_grant};
    use crate::auth::{Scope, TokenSet};
    use crate::state::{ApiState, FrameSource, ServerLock};

    fn state(loopback_scope: Option<Scope>) -> ApiState {
        ApiState {
            frames: FrameSource::new(),
            tokens: Arc::new(ServerLock::new(TokenSet::default())),
            controller: Arc::new(crate::control::NoControl),
            assets: None,
            host: Arc::new(|| None),
            alerts: Arc::new(Vec::new),
            history: Arc::new(|_| Vec::new()),
            sensors: Arc::new(Vec::new),
            connectivity: Arc::new(|| {
                vitals_core::connectivity::ConnectivityReport::from_parts(None, Vec::new(), None)
            }),
            version: "test".into(),
            loopback_scope,
            pairing: None,
            agents: None,
        }
    }

    fn peer(text: &str) -> SocketAddr {
        text.parse().unwrap()
    }

    #[test]
    fn a_lan_peer_is_never_granted_the_loopback_scope() {
        // The bypass is keyed on the peer, not the listener: a `0.0.0.0`
        // listener with the bypass on would otherwise hand control to
        // everything on the network.
        let s = state(Some(Scope::Control));
        assert_eq!(loopback_grant(&s, Some(peer("192.168.1.5:1234"))), None);
        assert_eq!(loopback_grant(&s, Some(peer("[fe80::1]:1234"))), None);
    }

    #[test]
    fn loopback_v4_and_v6_peers_get_exactly_the_configured_scope() {
        let s = state(Some(Scope::Read));
        assert_eq!(
            loopback_grant(&s, Some(peer("127.0.0.1:50000"))),
            Some(Scope::Read)
        );
        assert_eq!(
            loopback_grant(&s, Some(peer("[::1]:50000"))),
            Some(Scope::Read)
        );
    }

    #[test]
    fn loopback_grants_nothing_when_the_host_has_not_opted_in() {
        // The LAN server's configuration. Loopback callers there still need
        // a token, exactly as before this bypass existed.
        let s = state(None);
        assert_eq!(loopback_grant(&s, Some(peer("127.0.0.1:50000"))), None);
    }

    #[test]
    fn an_unknown_peer_fails_closed() {
        // No connect info means the router was driven without a socket;
        // an auth bypass must not fire on missing information.
        let s = state(Some(Scope::Control));
        assert_eq!(loopback_grant(&s, None), None);
    }

    #[test]
    fn a_read_scope_websocket_message_is_forbidden_before_it_is_parsed() {
        // Malformed and well-formed messages must get the same answer, or a
        // read-only client learns the schema from the difference.
        let s = state(None);
        let garbage = handle_control(&s, Scope::Read, "not json {");
        let valid = handle_control(
            &s,
            Scope::Read,
            r#"{"action":"suspend","key":{"pid":1,"startTime":1}}"#,
        );
        assert_eq!(garbage, valid);
        assert!(garbage.contains("forbidden"), "{garbage}");
        assert!(!garbage.contains("could not read"), "{garbage}");
    }

    #[test]
    fn a_control_scope_websocket_message_that_does_not_parse_is_reported_as_unreadable() {
        let s = state(None);
        let reply = handle_control(&s, Scope::Control, "not json {");
        assert!(reply.contains("could not read the request"), "{reply}");
    }

    #[tokio::test]
    async fn a_connection_that_never_completes_its_head_is_failed_at_the_deadline() {
        use tokio::io::AsyncReadExt as _;
        // The slowloris shape: the socket is open, the head never ends, and
        // the client then goes silent — so the read must be woken by the
        // timer, not merely checked when bytes arrive.
        let (server_io, _client) = tokio::io::duplex(64);
        let mut guard = SlowlorisGuard::new(server_io, Duration::from_millis(40));
        let mut buf = [0_u8; 16];
        let error = guard.read(&mut buf).await.expect_err("the read must fail");
        assert_eq!(error.kind(), std::io::ErrorKind::TimedOut);
    }

    #[tokio::test]
    async fn a_completed_head_disarms_the_deadline_for_the_rest_of_the_connection() {
        use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
        let (server_io, mut client) = tokio::io::duplex(256);
        let mut guard = SlowlorisGuard::new(server_io, Duration::from_millis(40));
        client
            .write_all(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n")
            .await
            .unwrap();
        let mut buf = [0_u8; 64];
        let n = guard.read(&mut buf).await.unwrap();
        assert_eq!(&buf[..n], b"GET / HTTP/1.1\r\nHost: x\r\n\r\n");
        // Past the deadline: a completed head must keep working — a streamed
        // response is one request held open for minutes.
        tokio::time::sleep(Duration::from_millis(80)).await;
        client.write_all(b"BODY").await.unwrap();
        let n = guard.read(&mut buf).await.unwrap();
        assert_eq!(&buf[..n], b"BODY");
    }
}
