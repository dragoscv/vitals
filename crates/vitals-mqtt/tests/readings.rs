//! Reading *from* a broker, against a real one.
//!
//! The unit tests in `src/subscribe.rs` cover the pure half: topic filters,
//! JSON paths, refusals, scales. What they cannot cover is the half that only
//! exists on a socket — that a message arriving on the wire becomes a reading
//! with the right unit and a receipt time, and that a topic nobody asked for
//! becomes nothing at all. That is this file, and it needs a broker, so it
//! reads `VITALS_MQTT_TEST_BROKER` and **skips loudly** when that is unset: a
//! plain `cargo test -p vitals-mqtt` passes with no broker. To run it:
//!
//! ```text
//! docker run --rm -p 1883:1883 eclipse-mosquitto:2
//! # or, with no image to pull: npx --yes aedes-cli@1.0.2 --port 1883
//! VITALS_MQTT_TEST_BROKER=mqtt://127.0.0.1:1883 cargo test -p vitals-mqtt -- --nocapture
//! ```
//!
//! The device is stood in for by a second client that publishes, which is also
//! how the freshness property is proved: the timestamp on a reading is when
//! **this** machine received it, so it must be close to now — a broker replay
//! of a message published an hour ago cannot make an old value look fresh.

#![allow(clippy::expect_used, clippy::unwrap_used)]

mod common;

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rumqttc::{AsyncClient, MqttOptions, QoS};
use tokio::sync::mpsc;
use vitals_mqtt::subscribe::SensorSubscription;
use vitals_mqtt::{MqttConfig, Subscriber, read_client_id};

/// A topic namespace unique to one test in one run.
///
/// Retained messages are the reason this exists. A broker keeps the last
/// retained payload per topic and replays it to every new subscription, so
/// two tests sharing a topic name would read each other's state — and a
/// wildcard test would read a topic it never published to, which is a
/// failure that looks like a bug in the matching and is not one. The process
/// id separates runs, the counter separates tests within a run.
fn namespace() -> String {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    format!(
        "vitals-it-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

fn subscription(id: &str, topic: &str, path: &str, unit: &str) -> SensorSubscription {
    SensorSubscription {
        id: id.to_owned(),
        name: id.to_owned(),
        topic: topic.to_owned(),
        path: path.to_owned(),
        unit: unit.to_owned(),
        scale: None,
    }
}

/// A reader configuration. `node` is passed explicitly and differs per test:
/// the client id is `<node>-read-<pid>`, so two readers started by one test
/// binary with no node would share an id, and MQTT evicts the older session —
/// which is a real way to lose readings and not a property of this code.
fn config(url: &str, node: &str, sensors: Vec<SensorSubscription>) -> MqttConfig {
    let mut config = MqttConfig {
        url: url.to_owned(),
        node: node.to_owned(),
        ..MqttConfig::default()
    };
    config.reads.enabled = true;
    config.reads.sensors = sensors;
    config
}

/// A client that stands in for the room sensor.
///
/// Its client id carries the namespace for the same reason the reader's does:
/// one MQTT session per client id, so two stand-in devices with the same id
/// would evict each other and one test would wait forever for a message its
/// own device could no longer send.
fn device(url: &str, ns: &str) -> AsyncClient {
    let (broker, _, _) = vitals_mqtt::parse_broker_url(url).expect("the test broker parses");
    // The address comes from the URL the harness was given, so a broker on a
    // non-default port is used as-is rather than guessed at.
    let options = MqttOptions::new(format!("{ns}-device"), broker.host.clone(), broker.port);
    let (client, mut eventloop) = AsyncClient::new(options, 16);
    tokio::spawn(async move {
        // Drive the loop so the publishes below actually leave.
        while eventloop.poll().await.is_ok() {}
    });
    client
}

/// The next reading, or a panic explaining what never arrived.
async fn next_reading(
    receiver: &mut mpsc::Receiver<vitals_mqtt::SubscriptionReading>,
    what: &str,
) -> vitals_mqtt::SubscriptionReading {
    tokio::time::timeout(Duration::from_secs(10), receiver.recv())
        .await
        .unwrap_or_else(|_| panic!("no reading arrived for {what} within 10s"))
        .unwrap_or_else(|| panic!("the reader closed before delivering {what}"))
}

/// Nothing is delivered within a short window.
///
/// Asserted as "no reading for *that* topic", not "no message at all": a
/// broker replays retained messages to every new subscription, so a reconnect
/// can legitimately deliver the same reading a second time, and a test that
/// called that a failure would be flaky about a property nobody claims.
async fn no_reading_for(
    receiver: &mut mpsc::Receiver<vitals_mqtt::SubscriptionReading>,
    what: &str,
    matches: impl Fn(&vitals_mqtt::SubscriptionReading) -> bool,
) {
    let deadline = tokio::time::Instant::now() + Duration::from_millis(700);
    while let Ok(Some(reading)) = tokio::time::timeout_at(deadline, receiver.recv()).await {
        assert!(!matches(&reading), "{what} produced a reading: {reading:?}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_reading_published_on_the_broker_becomes_a_reading_in_the_app() {
    let Some(url) = common::broker_url() else {
        common::no_broker_skip("a reading published on the broker becomes a reading");
        return;
    };

    let ns = namespace();
    let room = format!("{ns}/room");
    let kitchen = format!("{ns}/kitchen");
    // Taken before the reader exists: the retained payload can be replayed the
    // instant the subscription is accepted, which can be before this test has
    // finished publishing it, so a window opened after the publish would be a
    // window the reading is allowed to have already escaped.
    let before = now_ms();
    let sensors = vec![
        subscription("room-temp", &room, "temperature", "celsius"),
        subscription("room-hum", &room, "humidity", "percent"),
    ];
    let (sink, mut received) = mpsc::channel(16);
    let subscriber =
        Subscriber::spawn(&config(&url, &ns, sensors), sink).expect("the reader starts");

    let device = device(&url, &ns);
    // Retained, so the delivery cannot race the subscription: if the message
    // lands before the reader has subscribed, the broker replays it. The
    // reader itself is proved to be subscribed by the reading arriving.
    device
        .publish(
            &room,
            QoS::AtLeastOnce,
            true,
            r#"{"temperature":21.4,"humidity":48.2}"#,
        )
        .await
        .expect("the device publishes");

    let first = next_reading(&mut received, "the temperature").await;
    let second = next_reading(&mut received, "the humidity").await;
    let after = now_ms();

    // One payload, two readings: the room sensor reports both in one message.
    let ids: Vec<&str> = vec![&first.sensor_id, &second.sensor_id];
    assert!(ids.contains(&"room-temp"), "{ids:?}");
    assert!(ids.contains(&"room-hum"), "{ids:?}");
    let temperature = if first.sensor_id == "room-temp" {
        &first
    } else {
        &second
    };
    let humidity = if first.sensor_id == "room-hum" {
        &first
    } else {
        &second
    };
    assert!((temperature.value - 21.4).abs() < 1e-9, "{temperature:?}");
    assert_eq!(temperature.unit, "celsius");
    assert!((humidity.value - 48.2).abs() < 1e-9, "{humidity:?}");
    assert_eq!(humidity.unit, "percent");
    assert_eq!(temperature.topic, room);

    // The receipt time is this machine's clock at the moment the message
    // arrived, which is what the freshness windows in the app measure. A
    // payload's own timestamp cannot extend a reading's life.
    assert!(
        temperature.at_ms >= before && temperature.at_ms <= after,
        "receipt time {} was not between {before} and {after}",
        temperature.at_ms
    );

    // A topic nobody asked for, and a payload that carries no number: neither
    // may produce a reading, and neither may produce a zero.
    device
        .publish(&kitchen, QoS::AtLeastOnce, true, "21.4")
        .await
        .expect("the device publishes");
    no_reading_for(&mut received, "a topic nobody subscribed to", |reading| {
        reading.topic == kitchen
    })
    .await;

    // A second subscription on its own topic, whose payload carries no number:
    // publishing a word there must not become a reading. Kept apart from the
    // temperature topic so the assertion cannot be confused by a legitimate
    // replay of the reading above.
    let status = format!("{ns}/status");
    let (status_sink, mut status_received) = mpsc::channel(4);
    let status_reader = Subscriber::spawn(
        &config(
            &url,
            &format!("{ns}-status"),
            vec![subscription(
                "room-status",
                &status,
                "temperature",
                "celsius",
            )],
        ),
        status_sink,
    )
    .expect("the second reader starts");
    device
        .publish(&status, QoS::AtLeastOnce, true, "online")
        .await
        .expect("the device publishes");
    no_reading_for(&mut status_received, "a payload with no number", |_| true).await;

    subscriber.shutdown();
    status_reader.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_wildcard_reads_a_topic_it_was_not_named_for() {
    let Some(url) = common::broker_url() else {
        common::no_broker_skip("a wildcard reads a topic it was not named for");
        return;
    };

    let ns = namespace();
    let attic = format!("{ns}/attic");
    let sensors = vec![subscription(
        "any-room",
        &format!("{ns}/+"),
        "temperature",
        "celsius",
    )];
    let (sink, mut received) = mpsc::channel(16);
    let subscriber =
        Subscriber::spawn(&config(&url, &ns, sensors), sink).expect("the reader starts");

    let device = device(&url, &ns);
    device
        .publish(&attic, QoS::AtLeastOnce, true, r#"{"temperature":3.5}"#)
        .await
        .expect("the device publishes");

    let reading = next_reading(&mut received, "the wildcard subscription").await;
    assert_eq!(reading.sensor_id, "any-room");
    assert_eq!(reading.topic, attic);
    assert!((reading.value - 3.5).abs() < 1e-9, "{reading:?}");

    subscriber.shutdown();
}

#[test]
fn the_reader_and_the_publisher_never_share_a_client_id_on_a_real_broker() {
    // Two connections on one client id evict each other, and the publisher is
    // the one Home Assistant is watching. This is asserted here, next to the
    // broker tests, because that is where sharing one would be noticed.
    let node = "vitals_it";
    assert_ne!(
        read_client_id(node),
        vitals_mqtt::publisher::client_id(node),
        "a reader that took the publisher's client id would evict it"
    );
}

#[test]
fn a_configuration_with_no_usable_subscription_refuses_to_open_a_socket() {
    let mut config = MqttConfig {
        url: "mqtt://127.0.0.1:1883".to_owned(),
        ..MqttConfig::default()
    };
    config.reads.enabled = true;
    let (sink, _received) = mpsc::channel(1);
    assert!(matches!(
        Subscriber::spawn(&config, sink),
        Err(vitals_mqtt::SubscribeError::NothingToRead)
    ));
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|since| i64::try_from(since.as_millis()).ok())
        .unwrap_or(0)
}
