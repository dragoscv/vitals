//! The direction that closes the loop: a reading Vitals took *from* the
//! broker, offered back *to* Home Assistant as a sensor of this machine.
//!
//! [`crate::subscribe`] reads a room thermometer somebody else publishes.
//! This module relays that number back onto the broker under Vitals' own node,
//! so the user's Home Assistant sees one device — Vitals — that also carries
//! the thermometer, rather than a second device an automation has to be told
//! about separately. The reading is re-derived from its id and its unit, never
//! trusted as a pre-built entity:
//!
//! - **A sensor, and only a sensor.** Every entity here is a
//!   [`Component::Sensor`]: no `switch`, `button` or `number` is ever
//!   announced, in this module or any other, so nothing on the Home Assistant
//!   side can act on this machine. The rule has held since the first MQTT
//!   release and is the same one [`crate::publisher`] keeps.
//! - **A unit nothing can name is refused.** `bananas` becomes `None`, never a
//!   guess: a number with a unit Home Assistant does not recognise is a sensor
//!   it renders as a bare string, which is worse than an absent one. The same
//!   discipline [`crate::subscribe`] applies on the way in.
//! - **A value that is not a finite number is refused.** `NaN` and an infinity
//!   are not readings, and publishing one would put a permanent `NaN` on the
//!   dashboard.
//! - **The entity id cannot collide with a machine sensor.** Every external
//!   reading is slugged with an `ext_` prefix, so `ext_…` and the machine's own
//!   `cpu`, `memory`, … occupy different halves of the namespace no matter what
//!   the user names a subscription.
//!
//! Everything here is a pure function of its arguments: no socket, no clock,
//! no broker. The topics it returns are the exact strings a broker sees, which
//! `tests/announce.rs` proves against a real one.

use serde_json::{Value, json};

use crate::discovery::DeviceInfo;
use crate::policy;
use crate::subscribe::SubscriptionReading;
use crate::topics::{self, Component};

/// The Home Assistant unit one of the app's unit spellings maps to.
///
/// `unit` is the `unit_of_measurement` string a discovery document carries;
/// `device_class` is Home Assistant's reading class, and is `None` wherever
/// the unit alone does not settle it — a percentage is as plausibly humidity
/// as it is a battery, so guessing one would file a thermometer's reading under
/// the wrong card.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnitMapping {
    /// The Home Assistant `unit_of_measurement`, e.g. `°C`.
    pub unit: &'static str,
    /// The `device_class` Home Assistant should read the number as, when the
    /// unit names exactly one.
    pub device_class: Option<&'static str>,
}

/// Maps a Vitals unit spelling to its Home Assistant unit.
///
/// The four spellings [`crate::subscribe::UNITS`] declares, compared
/// case-insensitively. `None` for anything else, including the app's own
/// `unknown`: a number nothing can interpret must be refused at the boundary
/// rather than published with a made-up unit.
#[must_use]
pub fn unit_mapping(unit: &str) -> Option<UnitMapping> {
    let unit = unit.trim().to_ascii_lowercase();
    match unit.as_str() {
        "celsius" => Some(UnitMapping {
            unit: "°C",
            device_class: Some("temperature"),
        }),
        "percent" => Some(UnitMapping {
            unit: "%",
            device_class: None,
        }),
        "rpm" => Some(UnitMapping {
            unit: "RPM",
            device_class: None,
        }),
        "ppm" => Some(UnitMapping {
            unit: "ppm",
            device_class: None,
        }),
        _ => None,
    }
}

/// A stable 32-bit FNV-1a hash of the raw reading id.
///
/// Deliberately not [`std::collections::hash_map::DefaultHasher`]: that is
/// seeded per process, so the suffix it produced would change on every restart
/// and the dashboard would grow a fresh entity each time instead of updating
/// the one it already has. FNV-1a is deterministic and needs no dependency.
fn stable_hash(text: &str) -> u32 {
    const OFFSET: u32 = 0x811c_9dc5;
    const PRIME: u32 = 0x0100_0193;
    let mut hash = OFFSET;
    for byte in text.as_bytes() {
        hash ^= u32::from(*byte);
        hash = hash.wrapping_mul(PRIME);
    }
    hash
}

/// The `<object>` an external reading announces under: `ext_<slug>_<hash>`.
///
/// Two things make the id safe rather than convenient. The `ext_` prefix puts
/// every external reading in a half of the namespace a machine sensor's object
/// (`cpu`, `memory`, …) can never reach by accident. The hash of the **raw**
/// id is what makes the slug collision-free: the readable half is lossy on
/// purpose — `Room Temp` and `room-temp` both slug to `room_temp` — and two
/// readings that shared an entity id would silently overwrite each other, so
/// the deterministic hash of the original keeps them apart while staying
/// stable across a restart.
#[must_use]
pub fn entity_slug(sensor_id: &str) -> String {
    let mut readable = String::with_capacity(sensor_id.len());
    for ch in sensor_id.chars() {
        if ch.is_ascii_alphanumeric() {
            readable.push(ch.to_ascii_lowercase());
        } else {
            readable.push('_');
        }
    }
    format!("ext_{readable}_{:08x}", stable_hash(sensor_id))
}

/// The discovery document for one external reading, and the state topic the
/// value belongs on.
#[derive(Debug, Clone, PartialEq)]
pub struct Announcement {
    /// `<discovery_prefix>/sensor/<node>/<object>/config`, published retained
    /// so a Home Assistant that starts later still learns the entity.
    pub discovery_topic: String,
    /// `<topic_prefix>/<node>/state/external/<slug>`, where the value goes.
    pub state_topic: String,
    /// The discovery body, ready to publish as JSON.
    pub discovery: Value,
}

/// Renders the announcement for one external reading, or `None` when it must
/// not be published at all.
///
/// `None` for a unit [`unit_mapping`] cannot name and for a value that is not
/// a finite number — see the module note. Both are refusals rather than
/// failures: the caller skips the reading instead of inventing a unit or a zero
/// for it. The reading is announced as a sensor of `device`, so Home Assistant
/// groups it with the machine's own entities on one card.
#[must_use]
pub fn announce(
    discovery_prefix: &str,
    topic_prefix: &str,
    device: &DeviceInfo,
    reading: &SubscriptionReading,
) -> Option<Announcement> {
    if !reading.value.is_finite() {
        return None;
    }
    let mapping = unit_mapping(&reading.unit)?;

    let object = entity_slug(&reading.sensor_id);
    let unique_id = topics::object_id(&device.node, &object);
    let key = format!("external/{object}");
    let state_topic = topics::state_topic(topic_prefix, &device.node, &key);
    let discovery_topic = topics::discovery_topic(
        discovery_prefix,
        Component::Sensor,
        &device.node,
        &unique_id,
    );

    // The display name, falling back to the id exactly as `subscribe` does, so
    // a subscription the user never named still has a label.
    let name = if reading.name.trim().is_empty() {
        reading.sensor_id.trim()
    } else {
        reading.name.trim()
    };

    let mut discovery = json!({
        "name": name,
        "unique_id": unique_id.clone(),
        "object_id": unique_id,
        "state_topic": state_topic.clone(),
        "unit_of_measurement": mapping.unit,
        // A relayed reading is a gauge, never a running total, so it is the
        // one state class that is right for all four units.
        "state_class": "measurement",
        "availability_topic": topics::availability_topic(topic_prefix, &device.node),
        "payload_available": policy::availability_payload(true),
        "payload_not_available": policy::availability_payload(false),
        "device": device_block(device),
    });
    // `device_class` must be absent, not null, when the unit does not settle
    // it: Home Assistant rejects a discovery document that names a class for a
    // unit it does not match, and a `null` is not the same as an omission.
    if let Some(map) = discovery.as_object_mut()
        && let Some(class) = mapping.device_class
    {
        map.insert("device_class".to_owned(), Value::from(class));
    }

    Some(Announcement {
        discovery_topic,
        state_topic,
        discovery,
    })
}

/// The `device` block, mirroring [`crate::discovery`]'s.
///
/// Duplicated rather than shared because `DeviceInfo`'s own block builder is
/// private to `discovery.rs` and that file is frozen for this change; the two
/// must move together. Home Assistant validates this block against its device
/// schema and discards the whole document if a key in it is unknown, so it
/// carries identity only — never availability, which belongs on the entity.
fn device_block(device: &DeviceInfo) -> Value {
    json!({
        "identifiers": [device.identifier],
        "name": device.name,
        "manufacturer": "Vitals",
        "sw_version": env!("CARGO_PKG_VERSION"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn device() -> DeviceInfo {
        DeviceInfo {
            node: "vitals_pc".to_owned(),
            name: "Vitals on PC".to_owned(),
            identifier: "vitals_pc".to_owned(),
        }
    }

    fn reading(id: &str, name: &str, unit: &str, value: f64) -> SubscriptionReading {
        SubscriptionReading {
            sensor_id: id.to_owned(),
            name: name.to_owned(),
            topic: format!("room/{id}"),
            unit: unit.to_owned(),
            value,
            at_ms: 1_700_000_000_000,
        }
    }

    fn celsius() -> SubscriptionReading {
        reading("room", "Room", "celsius", 21.4)
    }

    #[test]
    fn an_external_reading_announces_a_sensor_and_never_a_switch() {
        let announcement = announce("homeassistant", "vitals", &device(), &celsius())
            .expect("a nameable unit and a finite value announce");
        assert!(
            announcement
                .discovery_topic
                .starts_with("homeassistant/sensor/"),
            "{}",
            announcement.discovery_topic
        );
        // A `switch` needs a `command_topic`; an actionable entity needs one of
        // the rest. None may appear down this path, and the component segment
        // in the topic is the proof that what Home Assistant creates cannot be
        // operated.
        let body = announcement
            .discovery
            .as_object()
            .expect("the discovery body is an object");
        for key in [
            "command_topic",
            "payload_on",
            "payload_off",
            "state_on",
            "min",
            "max",
        ] {
            assert!(
                !body.contains_key(key),
                "{key} would make the entity actionable"
            );
        }
    }

    #[test]
    fn the_slug_prefixes_external_readings_so_a_machine_sensor_cannot_collide() {
        let slug = entity_slug("cpu");
        assert!(slug.starts_with("ext_"), "{slug}");
        // The machine's own cpu entity announces under the object `cpu`; an
        // external reading the user happened to call `cpu` must land elsewhere.
        assert_ne!(slug, "cpu");
        assert_ne!(
            topics::object_id("vitals_pc", &slug),
            topics::object_id("vitals_pc", "cpu")
        );
    }

    #[test]
    fn two_readings_with_similar_names_produce_different_entity_ids() {
        // The readable half is identical for both spellings, so only the hash
        // of the raw id keeps them apart — which is exactly why it is there.
        assert_ne!(entity_slug("Room Temp"), entity_slug("room-temp"));
        assert_ne!(entity_slug("room "), entity_slug("room_"));
        assert_ne!(entity_slug("sensor 1"), entity_slug("sensor-1"));
        // The readable half is still present for a human reading the topic.
        assert!(entity_slug("Room Temp").contains("room_temp"));
    }

    #[test]
    fn a_slug_is_stable_across_calls_because_the_entity_must_survive_a_restart() {
        assert_eq!(entity_slug("room"), entity_slug("room"));
        // A per-process hash would break this and grow a new entity each run.
        assert_eq!(entity_slug("room"), "ext_room_37fd327a");
    }

    #[test]
    fn an_unnameable_unit_is_refused_rather_than_guessed_at() {
        assert!(unit_mapping("bananas").is_none());
        assert!(unit_mapping("unknown").is_none());
        assert!(unit_mapping("").is_none());
        let bananas = reading("room", "Room", "bananas", 21.4);
        assert!(announce("homeassistant", "vitals", &device(), &bananas).is_none());
    }

    #[test]
    fn a_non_finite_value_is_refused_rather_than_published() {
        for value in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let reading = reading("room", "Room", "celsius", value);
            assert!(
                announce("homeassistant", "vitals", &device(), &reading).is_none(),
                "{value} must not become a reading"
            );
        }
    }

    #[test]
    fn the_discovery_payload_names_the_unit_and_the_device_block() {
        let announcement =
            announce("homeassistant", "vitals", &device(), &celsius()).expect("announced");
        let body = &announcement.discovery;
        assert_eq!(body["unit_of_measurement"], "°C");
        assert_eq!(body["device_class"], "temperature");
        assert_eq!(body["state_class"], "measurement");
        assert_eq!(body["device"]["identifiers"], json!(["vitals_pc"]));
        assert_eq!(body["device"]["name"], "Vitals on PC");
        assert_eq!(body["device"]["manufacturer"], "Vitals");
        assert_eq!(body["availability_topic"], "vitals/vitals_pc/availability");
        // Availability belongs on the entity; a key in the device block that
        // Home Assistant does not know discards the whole document.
        let block = body["device"].as_object().expect("a device object");
        for key in [
            "availability_topic",
            "payload_available",
            "payload_not_available",
        ] {
            assert!(
                !block.contains_key(key),
                "{key} belongs on the entity, not on the device"
            );
        }
    }

    #[test]
    fn a_percentage_has_no_device_class_because_the_unit_does_not_settle_it() {
        // A `%` is as plausibly humidity as a battery; inventing one would file
        // the reading under the wrong card.
        let mapping = unit_mapping("percent").expect("percent is nameable");
        assert_eq!(mapping.unit, "%");
        assert!(mapping.device_class.is_none());
        let body = announce(
            "homeassistant",
            "vitals",
            &device(),
            &reading("room", "Room", "percent", 48.2),
        )
        .expect("announced")
        .discovery;
        assert!(body.get("device_class").is_none(), "{body}");
    }

    #[test]
    fn the_state_topic_carries_the_slug_under_the_external_group() {
        let announcement =
            announce("homeassistant", "vitals", &device(), &celsius()).expect("announced");
        let slug = entity_slug("room");
        assert_eq!(
            announcement.state_topic,
            format!("vitals/vitals_pc/state/external/{slug}")
        );
        assert_eq!(
            announcement.discovery["state_topic"],
            announcement.state_topic
        );
        assert_eq!(
            announcement.discovery["unique_id"],
            format!("vitals_pc_{slug}")
        );
    }

    #[test]
    fn the_discovery_topic_is_the_one_home_assistant_reads() {
        let announcement =
            announce("homeassistant", "vitals", &device(), &celsius()).expect("announced");
        let slug = entity_slug("room");
        assert_eq!(
            announcement.discovery_topic,
            format!("homeassistant/sensor/vitals_pc/vitals_pc_{slug}/config")
        );
    }

    #[test]
    fn an_empty_display_name_falls_back_to_the_id() {
        let unnamed = reading("room", "   ", "celsius", 21.4);
        let announcement =
            announce("homeassistant", "vitals", &device(), &unnamed).expect("announced");
        assert_eq!(announcement.discovery["name"], "room");
    }
}
