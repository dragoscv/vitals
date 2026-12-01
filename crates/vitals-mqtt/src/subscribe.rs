//! The other direction: readings other devices publish, read back by Vitals.
//!
//! The publisher in this crate is read-only *towards* Home Assistant — it
//! announces sensors and never a `switch`, `button` or `number`, so nothing on
//! the other end can act on this machine. This module is the opposite
//! direction, and it is deliberately narrow:
//!
//! - **Nothing read here can reach hardware on its own.** A message becomes a
//!   number with a timestamp, and the only thing that may happen next is that
//!   the scenario engine applies a fan profile **the user already accepted**.
//!   There is no path from a topic to a fan write that skips that consent.
//! - **Opt-in, and named per topic.** Reading is off by default, and a
//!   subscription is a topic plus a declared unit — never "everything on the
//!   broker". A topic whose unit is unknown is refused at validation, because
//!   a number with no unit cannot be compared with anything.
//! - **A value that cannot be read is not a value.** An unparsable payload, a
//!   JSON path that is absent, a string that is not a number: each yields
//!   *nothing* rather than zero. Zero is a measurement; "unknown" is not. The
//!   caller keeps the previous reading until its freshness window closes, and
//!   the app then treats it as stale rather than as a cold room.
//! - **Broker internals are out of reach.** `#` does not match a topic
//!   starting with `$`, per the specification, so a subscription cannot
//!   accidentally pull in `$SYS` traffic.
//!
//! One consequence of retained messages is worth stating because it looks like
//! a defect and is not: a broker replays the last retained payload to every new
//! subscription, so after a reconnect the *same* reading arrives a second time,
//! carrying a **new receipt time**. A consumer must therefore be idempotent —
//! the app's registry is, it upserts by sensor id — and must not read a fresh
//! receipt time as evidence that the value itself was measured again. Where
//! that matters, publish without the retain flag; where it does not, a
//! duplicate is a timestamp refresh and nothing more.

use std::time::{SystemTime, UNIX_EPOCH};

use rumqttc::{AsyncClient, Event, MqttOptions, Packet, QoS, TlsConfiguration, Transport};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::config::{ConfigError, MqttConfig};
use crate::policy;

/// The units a subscription may declare.
///
/// The same spellings the app uses for a reading. `unknown` is deliberately
/// absent: a number nobody can interpret cannot take part in a rule, and
/// accepting it would let a scenario compare a percentage against a
/// temperature and look reasonable doing it.
pub const UNITS: [&str; 4] = ["celsius", "percent", "rpm", "ppm"];

/// One thing to read from the broker.
///
/// Serialised in `camelCase` like the rest of the wire contract, and
/// deserialisable on its own, so a settings file written before a field
/// existed still loads.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SensorSubscription {
    /// The id the app stores and a scenario refers to. Stable across restarts
    /// and across a rename of the display name.
    pub id: String,
    /// What the panel shows. Falls back to the id when empty.
    pub name: String,
    /// The MQTT topic filter. `+` and `#` are allowed where the specification
    /// allows them.
    pub topic: String,
    /// A dot path into a JSON payload: `temperature`, `env.temp`, `data.0.v`.
    /// **Empty means the whole payload is the number**, which is what a
    /// plain-text sensor publishes.
    pub path: String,
    /// One of [`UNITS`].
    pub unit: String,
    /// Multiplier applied after parsing, for devices that publish tenths or
    /// milli-units. `None` and `1.0` mean the same thing; zero is refused.
    pub scale: Option<f64>,
}

impl SensorSubscription {
    /// The name to show: the display name, or the id when none was given.
    #[must_use]
    pub fn label(&self) -> &str {
        if self.name.trim().is_empty() {
            self.id.as_str()
        } else {
            self.name.as_str()
        }
    }

    /// The multiplier to apply, with `None` read as `1.0`.
    #[must_use]
    pub fn multiplier(&self) -> f64 {
        self.scale.unwrap_or(1.0)
    }
}

/// Why a subscription cannot be used. Every variant names the offending
/// subscription, because a settings screen showing "invalid" without saying
/// which row is a bug report waiting to happen.
// No `Eq`: a scale is an `f64`, and `NaN != NaN` is the honest comparison for
// a value that is refused precisely when it is not a number.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum SubscriptionProblem {
    #[error("subscription #{index} has no id")]
    EmptyId { index: usize },
    #[error("subscription #{index} repeats the id {id:?}; ids must be unique")]
    DuplicateId { index: usize, id: String },
    #[error("subscription {id:?} has no topic")]
    EmptyTopic { id: String },
    #[error("subscription {id:?} has an unusable topic filter {topic:?}")]
    BadTopicFilter { id: String, topic: String },
    #[error("subscription {id:?} declares the unit {unit:?}, which nothing can interpret")]
    UnknownUnit { id: String, unit: String },
    #[error("subscription {id:?} has the scale {scale}, which would produce nothing usable")]
    BadScale { id: String, scale: f64 },
}

/// Whether a topic filter is legal MQTT.
///
/// `+` must occupy a whole level and `#` must be the last level, on its own.
/// A filter the broker would reject must be caught here: a subscription that
/// silently fails is a sensor that never appears, with nothing in the UI to
/// explain why.
#[must_use]
pub fn valid_filter(filter: &str) -> bool {
    if filter.is_empty() || filter.len() > 65_535 {
        return false;
    }
    let levels: Vec<&str> = filter.split('/').collect();
    levels.iter().enumerate().all(|(index, level)| {
        if level.contains('#') {
            return *level == "#" && index + 1 == levels.len();
        }
        !level.contains('+') || *level == "+"
    })
}

/// Whether `filter` matches `topic`.
///
/// `+` stands for exactly one level, `#` for the rest of the topic including
/// none — and, per the specification, a filter that does not itself start
/// with `$` never matches a topic that does, which is what keeps a wildcard
/// subscription away from the broker's own `$SYS` traffic.
#[must_use]
pub fn matches(filter: &str, topic: &str) -> bool {
    if !valid_filter(filter) || topic.is_empty() {
        return false;
    }
    if topic.starts_with('$') && !filter.starts_with('$') {
        return false;
    }
    let filter: Vec<&str> = filter.split('/').collect();
    let topic: Vec<&str> = topic.split('/').collect();
    for (index, level) in filter.iter().enumerate() {
        match *level {
            // Matches this level and every level after it, including none.
            "#" => return true,
            "+" => {
                if index >= topic.len() {
                    return false;
                }
            }
            literal => {
                if topic.get(index) != Some(&literal) {
                    return false;
                }
            }
        }
    }
    filter.len() == topic.len()
}

/// A finite number, or nothing.
fn finite(value: f64) -> Option<f64> {
    value.is_finite().then_some(value)
}

/// A plain-text number. Empty text and `NaN` are both "no reading".
fn number(text: &str) -> Option<f64> {
    text.parse::<f64>().ok().and_then(finite)
}

/// A JSON scalar as a number.
///
/// A numeric **string** is accepted, because plenty of devices publish
/// `"21.4"`; a boolean is not, because turning `true` into `1` would invent a
/// measurement nobody made.
fn json_number(value: &serde_json::Value) -> Option<f64> {
    match value {
        serde_json::Value::Number(number) => number.as_f64().and_then(finite),
        serde_json::Value::String(text) => number(text.trim()),
        _ => None,
    }
}

/// Reads one payload, following a dot path when there is one.
///
/// An empty `path` means the whole payload is the number. Returns `None` for
/// anything that is not a finite number: an unparsable payload, a missing
/// path, a JSON object where a value was expected, or a value that is not
/// numeric. `None` is the honest answer, and the caller must not turn it into
/// a zero.
#[must_use]
pub fn extract(payload: &str, path: &str) -> Option<f64> {
    let trimmed = payload.trim();
    if trimmed.is_empty() {
        return None;
    }
    if path.trim().is_empty() {
        return number(trimmed);
    }
    let document: serde_json::Value = serde_json::from_str(trimmed).ok()?;
    let mut node = &document;
    for step in path.split('.').filter(|step| !step.is_empty()) {
        node = match node {
            serde_json::Value::Object(map) => map.get(step)?,
            serde_json::Value::Array(items) => items.get(step.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    json_number(node)
}

/// Why a subscription could not be used, in the order a settings screen would
/// want to show them. Empty means every subscription is usable.
#[must_use]
pub fn problems(sensors: &[SensorSubscription]) -> Vec<SubscriptionProblem> {
    let mut found = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for (index, sensor) in sensors.iter().enumerate() {
        let id = sensor.id.trim();
        if id.is_empty() {
            found.push(SubscriptionProblem::EmptyId { index });
            continue;
        }
        if seen.contains(&id) {
            found.push(SubscriptionProblem::DuplicateId {
                index,
                id: id.to_owned(),
            });
        }
        seen.push(id);
        if sensor.topic.trim().is_empty() {
            found.push(SubscriptionProblem::EmptyTopic { id: id.to_owned() });
        } else if !valid_filter(sensor.topic.trim()) {
            found.push(SubscriptionProblem::BadTopicFilter {
                id: id.to_owned(),
                topic: sensor.topic.trim().to_owned(),
            });
        }
        let unit = sensor.unit.trim().to_ascii_lowercase();
        if !UNITS.contains(&unit.as_str()) {
            found.push(SubscriptionProblem::UnknownUnit {
                id: id.to_owned(),
                unit: sensor.unit.trim().to_owned(),
            });
        }
        if let Some(scale) = sensor.scale
            && (!scale.is_finite() || scale == 0.0)
        {
            found.push(SubscriptionProblem::BadScale {
                id: id.to_owned(),
                scale,
            });
        }
    }
    found
}

/// Whether every subscription in the list is usable.
#[must_use]
pub fn usable(sensors: &[SensorSubscription]) -> bool {
    !sensors.is_empty() && problems(sensors).is_empty()
}

/// A reading that arrived from the broker.
///
/// `at_ms` is when **this machine received it**, not a timestamp the payload
/// may carry: freshness is a property of the link between the two devices, and
/// a device with a wrong clock must not be able to make its own reading look
/// fresh forever.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionReading {
    pub sensor_id: String,
    pub name: String,
    pub topic: String,
    pub unit: String,
    pub value: f64,
    pub at_ms: i64,
}

/// Every reading one message produces.
///
/// A list, not one value: two subscriptions may legitimately watch the same
/// topic for different keys — a Zigbee sensor publishes temperature *and*
/// humidity in a single payload, and both are wanted.
///
/// Subscriptions with a problem are skipped rather than guessed at.
#[must_use]
pub fn read_message(
    sensors: &[SensorSubscription],
    topic: &str,
    payload: &str,
    at_ms: i64,
) -> Vec<SubscriptionReading> {
    sensors
        .iter()
        // Per-subscription validation, not per-list: a duplicate id is the
        // caller's problem to refuse before starting, while a row whose unit
        // nothing can interpret must never become a reading on its own.
        .filter(|sensor| problems(std::slice::from_ref(*sensor)).is_empty())
        .filter(|sensor| matches(sensor.topic.trim(), topic))
        .filter_map(|sensor| {
            let raw = extract(payload, &sensor.path)?;
            Some(SubscriptionReading {
                sensor_id: sensor.id.trim().to_owned(),
                name: sensor.label().trim().to_owned(),
                topic: topic.to_owned(),
                unit: sensor.unit.trim().to_ascii_lowercase(),
                value: raw * sensor.multiplier(),
                at_ms,
            })
        })
        .collect()
}

/// The filters to subscribe to: deduplicated and sorted.
///
/// Sorted so a re-subscription after a reconnect sends a byte-identical set of
/// packets, which is what makes the reconnect path assertable. Deduplicated
/// because the broker counts subscriptions per filter, and two rows watching
/// the same topic must not become two.
#[must_use]
pub fn filters_for(sensors: &[SensorSubscription]) -> Vec<String> {
    let mut filters: Vec<String> = sensors
        .iter()
        .map(|sensor| sensor.topic.trim().to_owned())
        .filter(|topic| valid_filter(topic))
        .collect();
    filters.sort();
    filters.dedup();
    filters
}

/// The client id a reading connection uses.
///
/// Distinct from the publisher's on purpose. MQTT holds one session per client
/// id, so a reader that shared the publisher's id would evict it — and the
/// publisher is the one Home Assistant is watching.
#[must_use]
pub fn read_client_id(node: &str) -> String {
    format!("{node}-read-{}", std::process::id())
}

/// Why reading could not start.
#[derive(Debug, thiserror::Error)]
pub enum SubscribeError {
    /// The broker address in the settings is unusable.
    #[error(transparent)]
    Config(#[from] ConfigError),
    /// No subscription is usable, so there would be nothing to do.
    #[error("no usable subscription: the broker would be opened for nothing")]
    NothingToRead,
}

/// A running reader. Dropping it stops the connection.
pub struct Subscriber {
    /// The event-loop driver. Aborted on shutdown.
    driver: JoinHandle<()>,
}

impl Subscriber {
    /// Connects and delivers every reading that matches to `sink`.
    ///
    /// # Errors
    /// [`SubscribeError::Config`] when the address cannot be parsed, and
    /// [`SubscribeError::NothingToRead`] when every subscription has a
    /// problem. A broker that is simply unreachable is **not** an error: the
    /// client retries by itself, so the link comes up when the broker does.
    pub fn spawn(
        config: &MqttConfig,
        sink: mpsc::Sender<SubscriptionReading>,
    ) -> Result<Self, SubscribeError> {
        // A clone, because the node id must be filled in and the caller's
        // settings are not ours to edit. `prepare` is idempotent, so a config
        // that already carries a node keeps it.
        let mut config = config.clone();
        let sensors = config.reads.sensors.clone();
        if !usable(&sensors) {
            return Err(SubscribeError::NothingToRead);
        }
        let broker = config.broker()?;
        config.prepare(&broker.host);
        let filters = filters_for(&sensors);

        let mut options = MqttOptions::new(read_client_id(&config.node), &broker.host, broker.port);
        options.set_keep_alive(policy::KEEP_ALIVE);
        options.set_clean_session(true);
        if let Ok((Some(user), password)) = config.credentials() {
            options.set_credentials(user, password.unwrap_or_default());
        }
        if broker.tls() {
            options.set_transport(Transport::Tls(TlsConfiguration::Native));
        }
        // Deliberately **no** Last Will here. The will is the publisher's way of
        // telling Home Assistant this machine went away; a reader that also
        // carried it would take the machine offline whenever the reader
        // happened to be the last connection to drop.
        let (client, mut eventloop) = AsyncClient::new(options, 32);

        let describe = config.describe();
        let driver = tokio::spawn(async move {
            tracing::info!(broker = %describe, filters = filters.len(), "MQTT reader started");
            loop {
                match eventloop.poll().await {
                    Ok(Event::Incoming(Packet::ConnAck(_))) => {
                        // `clean_session` means the broker forgot every
                        // subscription when the link dropped, so each accepted
                        // connection re-subscribes. Subscribing once in `spawn`
                        // would stop delivering readings after the first
                        // reconnect, silently — a laptop closing its lid is
                        // enough to trigger it.
                        for filter in &filters {
                            if let Err(error) = client.subscribe(filter, QoS::AtLeastOnce).await {
                                tracing::warn!(%error, filter, "MQTT reader could not subscribe");
                            }
                        }
                    }
                    Ok(Event::Incoming(Packet::Publish(message))) => {
                        let payload = String::from_utf8_lossy(&message.payload);
                        let readings = read_message(&sensors, &message.topic, &payload, now_ms());
                        for reading in readings {
                            // A closed receiver means the app is shutting down.
                            if sink.send(reading).await.is_err() {
                                return;
                            }
                        }
                    }
                    Ok(_) => {}
                    Err(error) => {
                        tracing::warn!(%error, "MQTT reader link down; the client reconnects by itself");
                        tokio::time::sleep(policy::backoff(1)).await;
                    }
                }
            }
        });

        Ok(Self { driver })
    }

    /// Stops the connection. There is nothing to say goodbye to: the reader
    /// publishes nothing, so it has no will to publish and no availability to
    /// retract, and it has nothing to flush. Synchronous for that reason —
    /// unlike the [`crate::Publisher`], which must send its `offline` first.
    pub fn shutdown(self) {
        self.driver.abort();
    }
}

impl std::fmt::Debug for Subscriber {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Subscriber").finish_non_exhaustive()
    }
}

/// Milliseconds since the Unix epoch, or zero when the clock is before it.
///
/// Zero is not a plausible reading time, and the app treats an unset clock as
/// "no age known", which is the safe direction for a freshness window.
fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|since| i64::try_from(since.as_millis()).ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sensor(id: &str, topic: &str, path: &str, unit: &str) -> SensorSubscription {
        SensorSubscription {
            id: id.to_owned(),
            name: id.to_owned(),
            topic: topic.to_owned(),
            path: path.to_owned(),
            unit: unit.to_owned(),
            scale: None,
        }
    }

    // ── topic filters ──────────────────────────────────────────────────

    #[test]
    fn a_plus_matches_exactly_one_level() {
        assert!(matches("zigbee2mqtt/+", "zigbee2mqtt/room"));
        assert!(!matches("zigbee2mqtt/+", "zigbee2mqtt/room/temp"));
        assert!(!matches("zigbee2mqtt/+", "zigbee2mqtt"));
    }

    #[test]
    fn a_hash_matches_the_rest_of_the_topic_including_nothing() {
        assert!(matches("home/room/#", "home/room/temp"));
        assert!(matches("home/room/#", "home/room/deep/inside/value"));
        assert!(matches("home/room/#", "home/room"));
        assert!(!matches("home/room/#", "home/other/temp"));
    }

    #[test]
    fn a_hash_that_is_not_the_last_level_is_refused_rather_than_guessed_at() {
        assert!(!valid_filter("home/#/temp"));
        assert!(!valid_filter("home/te#mp"));
        assert!(!valid_filter("home/te+mp"));
        assert!(valid_filter("#"));
        assert!(valid_filter("home/+/temp"));
        assert!(!valid_filter(""));
    }

    #[test]
    fn a_wildcard_never_reaches_the_brokers_own_topics() {
        assert!(!matches("#", "$SYS/broker/uptime"));
        assert!(!matches("+/broker", "$SYS/broker"));
        assert!(matches("$SYS/#", "$SYS/broker/uptime"));
    }

    #[test]
    fn an_illegal_filter_matches_nothing_at_all() {
        assert!(!matches("home/#/temp", "home/x/temp"));
        assert!(!matches("", "home"));
    }

    // ── reading a payload ──────────────────────────────────────────────

    #[test]
    fn an_empty_path_reads_the_whole_payload_as_a_number() {
        assert_eq!(extract("21.4", ""), Some(21.4));
        assert_eq!(extract("  21.4\n", ""), Some(21.4));
        assert_eq!(extract("21,4", ""), None);
        assert_eq!(extract("", ""), None);
        assert_eq!(extract("   ", ""), None);
    }

    #[test]
    fn a_json_path_reads_the_named_key() {
        let payload = r#"{"temperature":21.4,"humidity":48.2}"#;
        assert_eq!(extract(payload, "temperature"), Some(21.4));
        assert_eq!(extract(payload, "humidity"), Some(48.2));
        assert_eq!(extract(payload, "missing"), None);
    }

    #[test]
    fn a_json_path_walks_objects_and_indexes_arrays() {
        let payload = r#"{"env":{"in":{"temp":19.5}},"probe":[{"v":3.5}]}"#;
        assert_eq!(extract(payload, "env.in.temp"), Some(19.5));
        assert_eq!(extract(payload, "probe.0.v"), Some(3.5));
        assert_eq!(extract(payload, "probe.7.v"), None);
        assert_eq!(extract(payload, "probe.x.v"), None);
    }

    #[test]
    fn a_numeric_string_is_a_measurement_but_a_boolean_is_not() {
        assert_eq!(extract(r#"{"t":"21.4"}"#, "t"), Some(21.4));
        // A boolean is somebody's state, not a temperature: turning it into
        // 1.0 would invent a unit nobody measured.
        assert_eq!(extract(r#"{"t":true}"#, "t"), None);
        assert_eq!(extract(r#"{"t":null}"#, "t"), None);
        assert_eq!(extract(r#"{"t":{"v":1}}"#, "t"), None);
    }

    #[test]
    fn a_payload_that_is_not_json_reads_as_nothing_rather_than_as_zero() {
        assert_eq!(extract("online", "temperature"), None);
        assert_eq!(extract("}", "temperature"), None);
    }

    #[test]
    fn an_infinite_or_nan_number_is_refused() {
        assert_eq!(extract("NaN", ""), None);
        assert_eq!(extract("inf", ""), None);
        assert_eq!(extract(r#"{"t":1e400}"#, "t"), None);
    }

    // ── validation ─────────────────────────────────────────────────────

    #[test]
    fn a_usable_subscription_has_no_problems() {
        let sensors = [sensor("room", "zigbee2mqtt/room", "temperature", "celsius")];
        assert!(problems(&sensors).is_empty());
        assert!(usable(&sensors));
    }

    #[test]
    fn an_empty_list_is_not_usable_because_there_is_nothing_to_read() {
        assert!(!usable(&[]));
    }

    #[test]
    fn a_unit_nothing_can_interpret_is_refused() {
        let sensors = [sensor("room", "room/temp", "", "bananas")];
        assert_eq!(
            problems(&sensors),
            vec![SubscriptionProblem::UnknownUnit {
                id: "room".to_owned(),
                unit: "bananas".to_owned()
            }]
        );
        // `unknown` is what the app uses for "no unit", and it is refused here
        // for the same reason a wrong one is.
        assert_eq!(problems(&[sensor("r", "t", "", "unknown")]).len(), 1);
    }

    #[test]
    fn a_repeated_id_is_refused_because_a_reading_would_have_no_owner() {
        let sensors = [
            sensor("room", "a", "", "celsius"),
            sensor("room", "b", "", "celsius"),
        ];
        assert_eq!(
            problems(&sensors),
            vec![SubscriptionProblem::DuplicateId {
                index: 1,
                id: "room".to_owned()
            }]
        );
    }

    #[test]
    fn a_subscription_without_an_id_or_a_topic_names_the_row_that_is_wrong() {
        assert_eq!(
            problems(&[sensor("", "a", "", "celsius")]),
            vec![SubscriptionProblem::EmptyId { index: 0 }]
        );
        assert_eq!(
            problems(&[sensor("room", "  ", "", "celsius")]),
            vec![SubscriptionProblem::EmptyTopic {
                id: "room".to_owned()
            }]
        );
        assert!(matches!(
            problems(&[sensor("room", "a/#/b", "", "celsius")]).first(),
            Some(SubscriptionProblem::BadTopicFilter { .. })
        ));
    }

    #[test]
    fn a_scale_that_would_produce_nothing_usable_is_refused() {
        let mut zero = sensor("room", "a", "", "celsius");
        zero.scale = Some(0.0);
        assert_eq!(
            problems(&[zero]),
            vec![SubscriptionProblem::BadScale {
                id: "room".to_owned(),
                scale: 0.0
            }]
        );
        let mut nan = sensor("room", "a", "", "celsius");
        nan.scale = Some(f64::NAN);
        assert!(matches!(
            problems(&[nan]).first(),
            Some(SubscriptionProblem::BadScale { .. })
        ));
    }

    // ── one message, several readings ──────────────────────────────────

    #[test]
    fn one_payload_can_feed_two_subscriptions_watching_the_same_topic() {
        let sensors = [
            sensor("room-temp", "zigbee2mqtt/room", "temperature", "celsius"),
            sensor("room-hum", "zigbee2mqtt/room", "humidity", "percent"),
        ];
        let readings = read_message(
            &sensors,
            "zigbee2mqtt/room",
            r#"{"temperature":21.4,"humidity":48.2}"#,
            1_700_000_000_000,
        );
        assert_eq!(readings.len(), 2);
        assert_eq!(readings[0].sensor_id, "room-temp");
        assert_eq!(readings[0].value, 21.4);
        assert_eq!(readings[0].unit, "celsius");
        assert_eq!(readings[1].sensor_id, "room-hum");
        assert_eq!(readings[1].value, 48.2);
        assert_eq!(readings[1].at_ms, 1_700_000_000_000);
    }

    #[test]
    fn a_message_on_an_unwatched_topic_produces_nothing() {
        let sensors = [sensor("room", "zigbee2mqtt/room", "temperature", "celsius")];
        assert!(read_message(&sensors, "zigbee2mqtt/kitchen", "21", 1).is_empty());
    }

    #[test]
    fn a_message_without_a_readable_value_produces_nothing_rather_than_a_zero() {
        let sensors = [sensor("room", "room", "temperature", "celsius")];
        for payload in ["", "online", "{}", r#"{"temperature":null}"#] {
            assert!(
                read_message(&sensors, "room", payload, 1).is_empty(),
                "payload {payload:?} must not become a reading"
            );
        }
    }

    #[test]
    fn a_scale_is_applied_and_a_missing_one_means_one() {
        let mut tenths = sensor("room", "room", "t", "celsius");
        tenths.scale = Some(0.1);
        let readings = read_message(&[tenths], "room", r#"{"t":214}"#, 1);
        // `214 * 0.1` is 21.400000000000002 in binary floating point, so a
        // scaled reading is compared with a tolerance. It is not rounded here
        // on purpose: rounding would hide real precision from a comparison
        // against a threshold, and the hysteresis is what absorbs the noise.
        let scaled = readings[0].value;
        assert!((scaled - 21.4).abs() < 1e-9, "{scaled}");
        let plain = sensor("room", "room", "t", "celsius");
        assert_eq!(
            read_message(&[plain], "room", r#"{"t":21.4}"#, 1)[0].value,
            21.4
        );
    }

    #[test]
    fn a_problematic_subscription_is_skipped_while_a_good_one_still_reads() {
        let sensors = [
            sensor("bad", "room", "temperature", "bananas"),
            sensor("good", "room", "temperature", "celsius"),
        ];
        let readings = read_message(&sensors, "room", r#"{"temperature":19.0}"#, 1);
        assert_eq!(readings.len(), 1);
        assert_eq!(readings[0].sensor_id, "good");
    }

    #[test]
    fn an_empty_display_name_falls_back_to_the_id() {
        let mut unnamed = sensor("room", "room", "", "celsius");
        unnamed.name = String::new();
        assert_eq!(read_message(&[unnamed], "room", "20", 1)[0].name, "room");
    }

    // ── the set of subscriptions, and the client id ────────────────────

    #[test]
    fn the_filters_are_deduplicated_and_sorted_so_a_reconnect_repeats_itself() {
        let sensors = [
            sensor("b", "z/two", "", "celsius"),
            sensor("a", "z/one", "", "celsius"),
            sensor("c", "z/two", "other", "percent"),
            sensor("illegal", "a/#/b", "", "celsius"),
        ];
        assert_eq!(filters_for(&sensors), vec!["z/one", "z/two"]);
        // Calling it twice is the same list, which is what a re-subscribe
        // after a reconnect sends.
        assert_eq!(filters_for(&sensors), filters_for(&sensors));
    }

    #[test]
    fn the_reader_never_shares_the_publishers_client_id() {
        let node = "vitals_host";
        assert_ne!(read_client_id(node), crate::publisher::client_id(node));
        assert!(read_client_id(node).starts_with(node));
    }
}
