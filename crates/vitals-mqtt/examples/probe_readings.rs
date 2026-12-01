//! Prints, one JSON line per reading, exactly what the desktop delivers to the
//! webview when a broker message matches a subscription — so a test can feed a
//! *real* reading through the app's shipped converter and catch a rename on
//! either side of the language boundary.
//!
//! `cargo run -p vitals-mqtt --example probe_readings -- <topic> <json-key> [unit]`
//!
//! Needs `VITALS_MQTT_TEST_BROKER` (for example `mqtt://127.0.0.1:18830`).
//! With it unset the probe refuses to start rather than measuring nothing: a
//! probe that silently reads no broker is worse than no probe at all.
//!
//! The probe listens for [`LISTEN_SECS`] seconds and then exits on its own,
//! printing nothing more. The bound exists so a caller can never hang waiting
//! on it: a reading that has not arrived by then is not going to.
//!
//! Each line is one [`SubscriptionReading`] serialised exactly as the desktop
//! emits it on its `mqtt-reading` event — camelCase, so `sensorId`, `name`,
//! `topic`, `unit`, `value`, `atMs` — flushed as soon as it is written, so a
//! reader sees a reading as it arrives rather than when a buffer happens to
//! fill. The desktop's own bridge does exactly this: it takes a reading from
//! [`Subscriber`] and hands it to the webview unchanged, so this probe and the
//! app cannot diverge without a test noticing.

// A probe exists to print what it observed; that is the whole point of it.
#![allow(clippy::print_stdout)]

use std::io::Write;
use std::time::Duration;

use tokio::sync::mpsc;
use vitals_mqtt::{MqttConfig, ReadsConfig, SensorSubscription, Subscriber, SubscriptionReading};

/// The sensor id each reading is emitted under.
///
/// Fixed so the contract test that reads this output can name the exact
/// reading it expects to see.
const SENSOR_ID: &str = "probe";

/// How long the probe listens before exiting, in seconds.
///
/// A reading either arrives within a second or two of the subscription being
/// accepted or not at all, so this is the longest a caller may wait — a bound,
/// not a measurement window.
const LISTEN_SECS: u64 = 6;

/// The environment variable naming the broker to read from.
const BROKER_ENV: &str = "VITALS_MQTT_TEST_BROKER";

/// The unit declared when the caller names none.
const DEFAULT_UNIT: &str = "celsius";

#[tokio::main]
async fn main() {
    let broker = match std::env::var(BROKER_ENV) {
        Ok(url) if !url.trim().is_empty() => url,
        _ => fail(&format!(
            "{BROKER_ENV} is not set; the probe has no broker to read and would measure nothing"
        )),
    };

    let mut args = std::env::args().skip(1);
    let topic = match args.next() {
        Some(topic) if !topic.trim().is_empty() => topic,
        _ => fail("usage: probe_readings <topic> <json-key> [unit]"),
    };
    let Some(key) = args.next() else {
        fail("usage: probe_readings <topic> <json-key> [unit]");
    };
    let unit = args.next().unwrap_or_else(|| DEFAULT_UNIT.to_owned());

    // The same configuration the desktop's bridge builds: the reader's own
    // switch, one subscription, and a node id that keeps this client's MQTT
    // session distinct from any other probe running at the same time.
    let pid = std::process::id();
    let config = MqttConfig {
        url: broker,
        node: format!("{SENSOR_ID}-{pid}"),
        reads: ReadsConfig {
            enabled: true,
            sensors: vec![SensorSubscription {
                id: SENSOR_ID.to_owned(),
                name: SENSOR_ID.to_owned(),
                topic,
                path: key,
                unit,
                scale: None,
            }],
        },
        ..MqttConfig::default()
    };

    let (sink, mut received) = mpsc::channel(32);
    let subscriber = match Subscriber::spawn(&config, sink) {
        Ok(subscriber) => subscriber,
        Err(error) => fail(&format!("the reader refused to start: {error}")),
    };

    let deadline = tokio::time::Instant::now() + Duration::from_secs(LISTEN_SECS);
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            break;
        }
        match tokio::time::timeout(remaining, received.recv()).await {
            Ok(Some(reading)) => print_reading(&reading),
            // Either the reader closed or the bound passed. Both mean there is
            // nothing more to print, so the probe exits and lets the caller move
            // on rather than waiting on it.
            Ok(None) | Err(_) => break,
        }
    }
    subscriber.shutdown();
}

/// Prints one reading as the desktop delivers it, and flushes immediately.
fn print_reading(reading: &SubscriptionReading) {
    match serde_json::to_string(reading) {
        Ok(line) => {
            println!("{line}");
            // Flushed after every line: a reader that is streaming has to see a
            // reading as it arrives, not when the buffer fills.
            let _ = std::io::stdout().flush();
        }
        Err(error) => eprintln!("probe_readings: could not serialise a reading: {error}"),
    }
}

/// Prints one line to stderr and exits non-zero.
///
/// A probe that cannot run has to say why rather than exit quietly, because a
/// silent exit reads as "there were no readings" — the failure this probe
/// exists to make visible.
fn fail(message: &str) -> ! {
    eprintln!("probe_readings: {message}");
    std::process::exit(2);
}
