//! Announcing an external reading, against a real broker.
//!
//! The unit tests in `src/announce.rs` cover the pure half: the slug, the unit
//! map, the refusals, the topic names. What they cannot cover is the half that
//! only exists on a socket — that the document and the value really land on the
//! topics a Home Assistant subscribes to, and that the document is retained so
//! an instance that starts **later** still finds the entity. That is this file,
//! and it needs a broker, so it reads `VITALS_MQTT_TEST_BROKER` and **skips
//! loudly** when that is unset: a plain `cargo test -p vitals-mqtt` passes with
//! no broker. To run it:
//!
//! ```text
//! docker run --rm -p 1883:1883 eclipse-mosquitto:2
//! # or, with no image to pull: npx --yes aedes-cli@1.0.2 --port 1883
//! VITALS_MQTT_TEST_BROKER=mqtt://127.0.0.1:1883 cargo test -p vitals-mqtt -- --nocapture
//! ```
//!
//! One detail of MQTT decides the shape of the assertions: retention is only
//! visible to a *later* subscriber, because a broker clears the retain flag
//! when it forwards a message live (MQTT 3.1.1, section 3.3.1.3). So a
//! subscriber connected before the publish proves the bytes were delivered,
//! and a second one connected afterwards proves the discovery document was
//! retained — and that the value was not, which is what stops a stale relayed
//! reading reappearing on a dashboard hours later.

#![allow(clippy::expect_used, clippy::unwrap_used)]

mod common;

use std::time::Duration;

use rumqttc::{AsyncClient, MqttOptions, QoS};
use serde_json::json;
use vitals_mqtt::announce::announce;
use vitals_mqtt::discovery::DeviceInfo;
use vitals_mqtt::subscribe::SubscriptionReading;
use vitals_mqtt::{parse_broker_url, policy};

use common::{HomeAssistant, TOPIC_PREFIX, broker_url, no_broker_skip};

/// A client that stands in for whatever is publishing the relay.
///
/// Its client id carries the node, for the same reason the reader's does: MQTT
/// keeps one session per client id, so two publishers with the same id would
/// evict each other and the reading would never leave.
fn publisher(url: &str, node: &str) -> AsyncClient {
    let (broker, _, _) = parse_broker_url(url).expect("the test broker parses");
    // The address comes from the URL the harness was given, so a broker on a
    // non-default port (18830 here, because 1883 is refused) is used as-is.
    let options = MqttOptions::new(format!("{node}-pub"), broker.host.clone(), broker.port);
    let (client, mut eventloop) = AsyncClient::new(options, 16);
    tokio::spawn(async move {
        // Drive the loop so the publishes below actually leave.
        while eventloop.poll().await.is_ok() {}
    });
    client
}

#[tokio::test(flavor = "multi_thread")]
async fn an_external_reading_reaches_a_broker_as_a_retained_sensor_a_late_home_assistant_can_find()
{
    let Some(url) = broker_url() else {
        no_broker_skip("an external reading is announced to a broker");
        return;
    };
    let broker = parse_broker_url(&url)
        .expect("VITALS_MQTT_TEST_BROKER is mqtt://host:port")
        .0;

    // The node carries the process id so a repeat run against a reused broker
    // does not inherit a retained discovery document from the previous one.
    let node = format!("vitals_ext_{}", std::process::id());
    let device = DeviceInfo {
        node: node.clone(),
        name: format!("Vitals on {node}"),
        identifier: node.clone(),
    };
    let reading = SubscriptionReading {
        sensor_id: "room thermometer".to_owned(),
        name: "Room Thermometer".to_owned(),
        topic: "home/room/temperature".to_owned(),
        unit: "celsius".to_owned(),
        value: 21.4,
        at_ms: 1_700_000_000_000,
    };
    let announcement = announce("homeassistant", TOPIC_PREFIX, &device, &reading)
        .expect("a nameable unit and a finite value announce");

    // A subscriber present before the publishes, as a running Home Assistant
    // is: a reading is not retained (see `policy::RETAIN_STATE`), so it must
    // already be listening when the value goes out.
    let live = HomeAssistant::connect(&broker, &node).await;
    live.wait_subscribed().await;

    let publisher = publisher(&url, &node);
    publisher
        .publish(
            &announcement.discovery_topic,
            QoS::AtLeastOnce,
            policy::RETAIN_DISCOVERY,
            serde_json::to_vec(&announcement.discovery).expect("the document serialises"),
        )
        .await
        .expect("publish the discovery document");
    publisher
        .publish(
            &announcement.state_topic,
            QoS::AtLeastOnce,
            policy::RETAIN_STATE,
            reading.value.to_string(),
        )
        .await
        .expect("publish the value");

    live.wait_until(10, "the discovery document", || {
        live.last_on(&announcement.discovery_topic).is_none()
    })
    .await;
    let config = live
        .last_on(&announcement.discovery_topic)
        .expect("the discovery document arrived")
        .json();
    assert_eq!(config["unit_of_measurement"], "°C");
    assert_eq!(config["device_class"], "temperature");
    assert_eq!(config["state_topic"], announcement.state_topic);
    assert_eq!(config["device"]["identifiers"], json!([node]));

    live.wait_until(10, "the value", || {
        live.last_on(&announcement.state_topic).is_none()
    })
    .await;
    assert_eq!(
        live.last_on(&announcement.state_topic)
            .expect("the value arrived")
            .text(),
        "21.4"
    );

    publisher
        .disconnect()
        .await
        .expect("disconnect the publisher");
    live.task.abort();

    // A Home Assistant that starts *later* must still find the entity: that is
    // what the retained flag buys, and only a subscriber that arrives after the
    // publish can observe it.
    let late = HomeAssistant::connect(&broker, &node).await;
    late.wait_subscribed().await;
    late.wait_until(10, "the retained discovery document", || {
        late.last_on(&announcement.discovery_topic).is_none()
    })
    .await;
    let replayed = late
        .last_on(&announcement.discovery_topic)
        .expect("the retained document was replayed");
    assert!(
        replayed.retain,
        "the discovery document must be retained, or a Home Assistant that restarts \
         would not know the entity exists"
    );

    // The value is state, not configuration, and is deliberately not retained:
    // a reading replayed from the broker's store after an unknown delay is a
    // lie about a room. A `SUBACK` does not promise the retained store has been
    // drained, so give the broker a moment before asserting what is *not* there.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        late.last_on(&announcement.state_topic).is_none(),
        "the value must not have been retained"
    );
    late.task.abort();
}
