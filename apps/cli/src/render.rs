//! Turning readings into text.
//!
//! Every formatter here takes the `Option` the model gives it and renders
//! `None` as an em dash. Nothing in this module ever turns an absent value
//! into a zero — that is the one rule the whole project is built on.

use comfy_table::{ContentArrangement, Table, presets};
use vitals_core::MachineSample;
use vitals_core::agents::{CloudCost, FleetStopKind, FleetStopRecord, FleetStopState};
use vitals_core::alerts::{Alert, AlertKind, AlertValue, Severity};
use vitals_core::metrics::SystemMetrics;
use vitals_core::process::{Process, ProcessState};
use vitals_core::provider::HostInfo;
use vitals_core::remote::SensorLine;
use vitals_core::units::{Bytes, BytesPerSec, Percent};
use vitals_ipc::attach::WidgetInfo;

/// What an unmeasured reading looks like.
pub const DASH: &str = "—";

pub fn bytes(value: Bytes) -> String {
    human(value.get(), "B")
}

pub fn rate(value: BytesPerSec) -> String {
    human(value.get(), "B/s")
}

pub fn percent(value: Percent) -> String {
    format!("{:.1} %", value.get())
}

/// `None` is a dash, never `0`.
pub fn opt<T>(value: Option<T>, f: impl Fn(T) -> String) -> String {
    value.map_or_else(|| DASH.to_owned(), f)
}

/// 1024-based, one decimal, unit suffix. The desktop shows the same scale.
fn human(raw: u64, unit: &str) -> String {
    const STEPS: [&str; 6] = ["", "K", "M", "G", "T", "P"];
    let mut value = raw as f64;
    let mut step = 0;
    while value >= 1024.0 && step < STEPS.len() - 1 {
        value /= 1024.0;
        step += 1;
    }
    if step == 0 {
        format!("{raw} {unit}")
    } else {
        format!("{value:.1} {}{unit}", STEPS[step])
    }
}

pub const fn state(value: ProcessState) -> &'static str {
    match value {
        ProcessState::Running => "running",
        ProcessState::Suspended => "suspended",
        ProcessState::Waiting => "waiting",
        ProcessState::NotResponding => "not responding",
        ProcessState::Zombie => "zombie",
    }
}

fn table() -> Table {
    let mut t = Table::new();
    t.load_style(presets::NOTHING)
        .set_content_arrangement(ContentArrangement::Disabled);
    t
}

/// The process table `ps` and `top` share.
pub fn processes(list: &[Process]) -> String {
    let mut t = table();
    t.set_header([
        "PID", "Name", "CPU %", "Memory", "Disk R", "Disk W", "State",
    ]);
    for p in list {
        t.add_row([
            p.key.pid.get().to_string(),
            p.name.clone(),
            format!("{:.1}", p.cpu.get()),
            bytes(p.memory_private),
            rate(p.disk_read),
            rate(p.disk_write),
            state(p.state).to_owned(),
        ]);
    }
    t.to_string()
}

/// Two-column key/value table.
pub fn pairs(rows: &[(&str, String)]) -> String {
    let mut t = table();
    for (k, v) in rows {
        t.add_row([(*k).to_owned(), v.clone()]);
    }
    t.to_string()
}

pub fn host(info: &HostInfo) -> Vec<(&'static str, String)> {
    vec![
        ("Host", info.hostname.clone()),
        (
            "OS",
            format!(
                "{} {} ({})",
                info.os_name, info.os_version, info.kernel_version
            ),
        ),
        ("Architecture", info.architecture.clone()),
        ("CPU", info.cpu_model.clone()),
        (
            "Cores",
            format!(
                "{} physical, {} logical",
                info.physical_cores, info.logical_cores
            ),
        ),
        ("Memory", bytes(info.total_memory)),
        ("Motherboard", opt(info.motherboard.clone(), |s| s)),
        ("BIOS", opt(info.bios_version.clone(), |s| s)),
        (
            "Virtual machine",
            if info.is_virtual_machine { "yes" } else { "no" }.to_owned(),
        ),
    ]
}

pub fn system(metrics: &SystemMetrics) -> Vec<(&'static str, String)> {
    let mut rows = vec![
        ("CPU", percent(metrics.cpu.total)),
        (
            "Memory used",
            format!(
                "{} of {} ({})",
                bytes(metrics.memory.used),
                bytes(metrics.memory.total),
                percent(metrics.memory.used_percent())
            ),
        ),
        (
            "Processes",
            opt(metrics.cpu.process_count, |n| n.to_string()),
        ),
        ("Threads", opt(metrics.cpu.thread_count, |n| n.to_string())),
        ("Uptime", uptime(metrics.cpu.uptime_secs)),
        (
            "CPU clock",
            opt(metrics.cpu.effective_clock, |h| {
                format!("{:.2} GHz", h.get() as f64 / 1e9)
            }),
        ),
        (
            "CPU temperature",
            opt(metrics.cpu.temperature, |c| format!("{:.0} °C", c.get())),
        ),
    ];
    for gpu in &metrics.gpus {
        rows.push((
            "GPU",
            format!("{}: {}", gpu.name, opt(gpu.utilization, percent)),
        ));
    }
    rows
}

/// A one-line header for `top`.
///
/// `alerts` is `None` when the list could not be read, and prints as a dash:
/// "Alerts 0" beside a server that refused the request would be a lie.
pub fn summary_line(metrics: &SystemMetrics, alerts: Option<usize>) -> String {
    let gpu = metrics
        .gpus
        .iter()
        .find_map(|g| g.utilization)
        .map_or_else(String::new, |u| format!("  GPU {}", percent(u)));
    let alerts = opt(alerts, |n| n.to_string());
    format!(
        "CPU {}  Mem {} / {}{gpu}  Alerts {alerts}",
        percent(metrics.cpu.total),
        bytes(metrics.memory.used),
        bytes(metrics.memory.total),
    )
}

pub fn uptime(secs: u64) -> String {
    let d = secs / 86_400;
    let h = (secs % 86_400) / 3_600;
    let m = (secs % 3_600) / 60;
    if d > 0 {
        format!("{d}d {h}h {m}m")
    } else {
        format!("{h}h {m}m")
    }
}

/// Sorts by CPU (busiest first) and truncates to `n` when `n > 0`.
pub fn top_by_cpu(mut list: Vec<Process>, n: usize) -> Vec<Process> {
    list.sort_by(|a, b| b.cpu.get().total_cmp(&a.cpu.get()));
    if n > 0 {
        list.truncate(n);
    }
    list
}

/// The sensor table `vitals sensors` prints. Every reading here is real: a
/// sensor the machine could not read is simply absent from the list, which is
/// why nothing in a row is ever dashed.
pub fn sensors(lines: &[SensorLine]) -> String {
    let mut t = table();
    t.set_header(["Key", "Label", "Value", "Unit", "Source", "Quality"]);
    for line in lines {
        t.add_row([
            line.key.clone(),
            line.label.clone(),
            format!("{:.2}", line.value),
            line.unit.clone(),
            line.source.clone(),
            line.quality.clone(),
        ]);
    }
    t.to_string()
}

/// The alert table `vitals alerts` prints.
///
/// `title` and `cause` are i18n keys the desktop renders in the user's
/// language; the CLI has no locale to render them with, so it names the
/// condition instead and shows the alert's own values beside it.
pub fn alerts(list: &[Alert]) -> String {
    let mut t = table();
    t.set_header(["Severity", "Kind", "Subject", "Values"]);
    for alert in list {
        let values = alert
            .values
            .iter()
            .map(|(key, value)| format!("{key}={}", alert_value(value)))
            .collect::<Vec<_>>()
            .join(", ");
        t.add_row([
            severity(alert.severity).to_owned(),
            alert_kind(alert.kind).to_owned(),
            alert.subject.clone(),
            values,
        ]);
    }
    t.to_string()
}

/// The widget table `vitals widget --list` prints.
///
/// Every field comes off the app's own report, with the wire spellings the
/// user can feed straight back to `--kind`, `--size` and `--layout`.
pub fn widgets(list: &[WidgetInfo]) -> String {
    let mut t = table();
    t.set_header(["ID", "Kind", "Size", "Layout"]);
    for widget in list {
        t.add_row([
            widget.id.clone(),
            widget.kind.as_str().to_owned(),
            widget.size.as_str().to_owned(),
            widget.layout.as_str().to_owned(),
        ]);
    }
    t.to_string()
}

/// The history table `vitals history` prints — one row per stored sample.
///
/// The optional columns (GPU, temperature, power) dash when the machine did
/// not report them for that sample, exactly as the summary does.
pub fn history(samples: &[MachineSample]) -> String {
    let mut t = table();
    t.set_header([
        "Time",
        "CPU %",
        "Kernel %",
        "Mem used",
        "Mem total",
        "Disk R",
        "Disk W",
        "Net RX",
        "Net TX",
        "GPU %",
        "Temp",
        "Power",
    ]);
    for sample in samples {
        t.add_row([
            sample.ts.to_string(),
            format!("{:.1}", sample.cpu_percent),
            format!("{:.1}", sample.cpu_kernel_percent),
            bytes(Bytes(sample.memory_used)),
            bytes(Bytes(sample.memory_total)),
            rate(BytesPerSec(sample.disk_read_bps)),
            rate(BytesPerSec(sample.disk_write_bps)),
            rate(BytesPerSec(sample.net_rx_bps)),
            rate(BytesPerSec(sample.net_tx_bps)),
            opt(sample.gpu_percent, |v| format!("{v:.1}")),
            opt(sample.cpu_temp_c, |v| format!("{v:.0} °C")),
            opt(sample.power_draw_w, |v| format!("{v:.1} W")),
        ]);
    }
    t.to_string()
}

/// The fleet-stop table `vitals fleet history` prints, newest first.
///
/// The two counts in a row are the two facts the record keeps: how far the
/// broadcast reached, and how many chats were measured working when the stop
/// was asked for. Either can be genuinely absent, and absence is never a zero
/// — a stop still being delivered has no count yet, a failed one has none,
/// and an unmeasured figure is said to be unmeasured.
pub fn fleet_history(rows: &[FleetStopRecord]) -> String {
    let mut t = table();
    t.set_header([
        "Time",
        "Action",
        "Scope",
        "Target",
        "Reached",
        "Active before",
        "Saved",
        "Reason",
    ]);
    for row in rows {
        t.add_row([
            row.at.clone(),
            stop_kind(row.kind).to_owned(),
            row.scope.clone(),
            row.target.clone().unwrap_or_else(|| DASH.to_owned()),
            reached(row.state, row.reached),
            active_before(row.active_before),
            cloud_cost(row.cloud_cost),
            row.reason.clone(),
        ]);
    }
    t.to_string()
}

/// What the cloud workspaces a stop suspended were costing per hour, or a dash
/// when it suspended none. A range while the machine type is unknown and one
/// figure once it is known - the same rule the count follows, applied to money
/// rather than to agents.
fn cloud_cost(cost: Option<CloudCost>) -> String {
    let Some(cost) = cost else {
        return DASH.to_owned();
    };
    let min = format!("{:.2}", cost.min_usd_per_hour);
    let max = format!("{:.2}", cost.max_usd_per_hour);
    if min == max {
        format!("${min}/h")
    } else {
        format!("${min}-${max}/h")
    }
}

/// The stop or the resume half of a pause.
const fn stop_kind(kind: FleetStopKind) -> &'static str {
    match kind {
        FleetStopKind::Stop => "stop",
        FleetStopKind::Resume => "resume",
    }
}

/// How far the broadcast reached, or why its number is not known. A stop that
/// is still being delivered or whose broadcast failed has no count at all; a
/// `sent` stop whose count was never measured is `unknown`, never `0`.
fn reached(state: FleetStopState, count: Option<u32>) -> String {
    match state {
        FleetStopState::Sending => "still being delivered".to_owned(),
        FleetStopState::Failed => "broadcast failed".to_owned(),
        FleetStopState::Sent => count.map_or_else(|| "unknown".to_owned(), |n| n.to_string()),
    }
}

/// How many chats were working when the stop was asked for, or that the figure
/// was not measured — a single sample cannot tell, and that is not a zero.
fn active_before(active_before: Option<u32>) -> String {
    active_before.map_or_else(|| "not measured".to_owned(), |n| n.to_string())
}

const fn severity(value: Severity) -> &'static str {
    match value {
        Severity::Info => "info",
        Severity::Warning => "warning",
        Severity::Critical => "critical",
    }
}

/// A human name for each condition. The wire name is camelCase and the
/// desktop's name is an i18n key; this is the third spelling, for a table
/// read in a terminal.
const fn alert_kind(kind: AlertKind) -> &'static str {
    match kind {
        AlertKind::CpuSustained => "cpu-sustained",
        AlertKind::CpuThrottled => "cpu-throttled",
        AlertKind::MemoryPressure => "memory-pressure",
        AlertKind::MemoryCommit => "memory-commit",
        AlertKind::DiskSaturated => "disk-saturated",
        AlertKind::DiskLatency => "disk-latency",
        AlertKind::DiskSpace => "disk-space",
        AlertKind::DiskHealth => "disk-health",
        AlertKind::GpuThrottled => "gpu-throttled",
        AlertKind::ThermalCpu => "thermal-cpu",
        AlertKind::NetworkErrors => "network-errors",
        AlertKind::BatteryLow => "battery-low",
        AlertKind::BatteryHealth => "battery-health",
        AlertKind::Custom => "custom",
        AlertKind::ServiceStopped => "service-stopped",
    }
}

fn alert_value(value: &AlertValue) -> String {
    match value {
        AlertValue::Number(n) => format!("{n}"),
        AlertValue::Text(s) => s.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vitals_core::fixtures;

    #[test]
    fn an_unmeasured_reading_renders_as_a_dash_not_zero() {
        assert_eq!(opt(None::<Percent>, percent), DASH);
        assert_eq!(opt(Some(Percent(12.5)), percent), "12.5 %");
        // A GPU with no counters must not read "0.0 %" in the summary.
        let mut metrics = fixtures::system();
        metrics.gpus.push(vitals_core::metrics::GpuMetrics {
            id: vitals_core::ids::GpuId(0),
            name: "Phantom".into(),
            vendor: vitals_core::metrics::GpuVendor::Unknown,
            engines: vec![],
            utilization: None,
            memory_used: None,
            memory_total: None,
            shared_memory_used: None,
            core_clock: None,
            memory_clock: None,
            temperature: None,
            hotspot_temperature: None,
            power: None,
            power_limit: None,
            fan_percent: None,
            fan_rpm: None,
            throttled: None,
            driver_version: None,
        });
        let rows = system(&metrics);
        let gpu = rows.iter().find(|(k, _)| *k == "GPU").expect("gpu row");
        assert!(gpu.1.ends_with(DASH), "{}", gpu.1);
        assert!(!summary_line(&metrics, Some(0)).contains("GPU"));
        // An alert list that could not be read is not an empty one.
        assert!(summary_line(&metrics, None).ends_with(&format!("Alerts {DASH}")));
        assert!(summary_line(&metrics, Some(0)).ends_with("Alerts 0"));
    }

    /// A row each for the states a stop can be in, so the two counts are
    /// pinned: sending and failed carry no count, an unmeasured one says so,
    /// and only a measured `sent` row shows a number.
    fn stop_row(
        state: FleetStopState,
        reached: Option<u32>,
        before: Option<u32>,
    ) -> FleetStopRecord {
        FleetStopRecord {
            at: "2026-12-01T02:35:39.928Z".to_owned(),
            kind: FleetStopKind::Stop,
            scope: "all".to_owned(),
            target: None,
            reason: "the owner asked".to_owned(),
            reached,
            active_before: before,
            state,
            cloud_cost: None,
        }
    }

    /// What the saved column says: a range while the machine type is unknown,
    /// one figure when it is known, and a dash when the stop suspended nothing.
    #[test]
    fn the_saved_column_bounds_a_cost_and_never_invents_one() {
        assert_eq!(cloud_cost(None), DASH);
        assert_eq!(
            cloud_cost(Some(CloudCost {
                min_usd_per_hour: 0.777,
                max_usd_per_hour: 2.6381,
            })),
            "$0.78-$2.64/h"
        );
        assert_eq!(
            cloud_cost(Some(CloudCost {
                min_usd_per_hour: 1.554,
                max_usd_per_hour: 1.554,
            })),
            "$1.55/h"
        );
    }

    #[test]
    fn a_fleet_row_never_prints_a_zero_in_place_of_an_unknown_count() {
        assert_eq!(
            reached(FleetStopState::Sending, None),
            "still being delivered"
        );
        assert_eq!(reached(FleetStopState::Failed, None), "broadcast failed");
        // A failed broadcast must not show a count even if one was recorded.
        assert_eq!(reached(FleetStopState::Failed, Some(4)), "broadcast failed");
        assert_eq!(reached(FleetStopState::Sent, None), "unknown");
        assert_eq!(reached(FleetStopState::Sent, Some(6)), "6");
        // The before-total is a separate fact and dashes/says so on its own.
        assert_eq!(active_before(None), "not measured");
        assert_eq!(active_before(Some(3)), "3");

        let table = fleet_history(&[
            stop_row(FleetStopState::Sending, None, None),
            stop_row(FleetStopState::Sent, Some(6), Some(3)),
        ]);
        assert!(table.contains("still being delivered"), "{table}");
        assert!(table.contains("not measured"), "{table}");
        assert!(!table.contains(" broadcast failed "), "{table}");
    }

    #[test]
    fn top_sorts_by_cpu_descending_and_truncates() {
        let list = vec![
            fixtures::process("low.exe", 1, 1.0),
            fixtures::process("high.exe", 2, 50.0),
            fixtures::process("mid.exe", 3, 10.0),
        ];
        let names: Vec<_> = top_by_cpu(list.clone(), 2)
            .into_iter()
            .map(|p| p.name)
            .collect();
        assert_eq!(names, vec!["high.exe", "mid.exe"]);
        assert_eq!(top_by_cpu(list, 0).len(), 3, "0 means no limit");
    }

    #[test]
    fn byte_sizes_scale_by_1024_with_one_decimal() {
        assert_eq!(bytes(Bytes(512)), "512 B");
        assert_eq!(bytes(Bytes(1536)), "1.5 KB");
        assert_eq!(rate(BytesPerSec(3 * 1024 * 1024)), "3.0 MB/s");
    }

    #[test]
    fn the_process_table_has_one_row_per_process_plus_header() {
        let text = processes(&[fixtures::process("a.exe", 7, 3.0)]);
        assert_eq!(text.lines().count(), 2, "{text}");
        assert!(text.contains("a.exe"));
    }

    #[test]
    fn a_sensor_row_prints_the_reading_it_was_given() {
        // Built by hand rather than through a fixture: this table's job is to
        // show the exact fields it is handed, and a fixture would only prove
        // it can print the fixture.
        let line = SensorLine {
            key: "cpu.package.temp".into(),
            label: "CPU package".into(),
            value: 41.5,
            unit: "°C".into(),
            source: "wmi".into(),
            quality: "good".into(),
        };
        let text = sensors(&[line]);
        assert!(text.contains("CPU package"), "{text}");
        assert!(text.contains("41.50"), "{text}");
        assert!(text.contains("wmi"), "{text}");
    }

    #[test]
    fn an_alert_row_names_its_condition_and_keeps_its_values() {
        let alert: Alert = serde_json::from_value(serde_json::json!({
            "kind": "diskSpace",
            "severity": "warning",
            "subject": "C:",
            "title": "dashboard.alert.diskSpace.title",
            "cause": "dashboard.alert.diskSpace.low",
            "values": { "freeGb": 3.0, "mount": "C:" },
            "route": null,
            "sinceSample": 4
        }))
        .expect("a valid alert fixture");
        let text = alerts(&[alert]);
        assert!(text.contains("warning"), "{text}");
        assert!(text.contains("disk-space"), "{text}");
        assert!(text.contains("freeGb=3"), "{text}");
        assert!(text.contains("mount=C:"), "{text}");
    }

    #[test]
    fn an_unmeasured_history_field_is_a_dash_not_a_zero() {
        let sample: MachineSample = serde_json::from_value(serde_json::json!({
            "ts": 1_700_000_000i64,
            "cpuPercent": 12.5,
            "cpuKernelPercent": 3.0,
            "memoryUsed": 8_589_934_592u64,
            "memoryTotal": 17_179_869_184u64,
            "diskReadBps": 0,
            "diskWriteBps": 0,
            "netRxBps": 0,
            "netTxBps": 0,
            "gpuPercent": null,
            "cpuTempC": null,
            "powerDrawW": null
        }))
        .expect("a valid sample fixture");
        let text = history(&[sample]);
        assert!(text.contains("12.5"), "{text}");
        // GPU, temperature and power were not reported: three dashes, no zero.
        assert_eq!(text.matches(DASH).count(), 3, "{text}");
    }
}
