// The Home/Lock Screen widget: a PC from the snapshot the app writes into the
// shared app group. It reads nothing else and holds no token — the same picture
// the watch gets, in a smaller frame.
//
// Revised for App Store review, which rejected iOS 1.3.0 under 4.4 - "there are
// insufficient features or functionality in your widgets". Three things changed
// in answer: the snapshot carries more readings (disk, network, processes,
// uptime), the widget can be aimed at one machine and led by one reading, and it
// has a large family that shows all of them at once.
//
// An unmeasured reading is the em dash Format.dash, never a zero.

import AppIntents
import SwiftUI
import VitalsCore
import WidgetKit

/// Localised string from the catalog this target shares with the app
/// (`Vitals/Localizable.xcstrings`, listed in project.yml).
func L(_ key: String, _ args: CVarArg...) -> String {
    let format = Bundle.main.localizedString(forKey: key, value: nil, table: nil)
    return args.isEmpty ? format : String(format: format, locale: .current, arguments: args)
}

struct VitalsEntry: TimelineEntry {
    let date: Date
    let snapshot: SharedSnapshot?
    /// The machine the user chose, when they chose one.
    let pcId: String?
    let metric: HeadlineMetric

    /// The chosen PC, else the headline the snapshot itself picks: the first
    /// live one, so a widget aimed at nothing still shows something useful.
    var pc: SharedPc? {
        guard let snapshot else { return nil }
        if let pcId, let chosen = snapshot.pcs.first(where: { $0.id == pcId }) { return chosen }
        return snapshot.headline
    }
}

struct VitalsProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> VitalsEntry {
        VitalsEntry(date: .now, snapshot: nil, pcId: nil, metric: .cpu)
    }

    func snapshot(for configuration: VitalsWidgetIntent, in context: Context) async -> VitalsEntry {
        entry(for: configuration)
    }

    func timeline(for configuration: VitalsWidgetIntent, in context: Context) async -> Timeline<VitalsEntry> {
        // The app reloads the timeline whenever it writes a new snapshot, so a
        // 5-minute fallback is only a safety net.
        Timeline(entries: [entry(for: configuration)], policy: .after(.now.addingTimeInterval(300)))
    }

    private func entry(for configuration: VitalsWidgetIntent) -> VitalsEntry {
        VitalsEntry(
            date: .now,
            snapshot: SharedSnapshotStore.load(),
            pcId: configuration.pc?.id,
            metric: configuration.metric ?? .cpu)
    }
}

struct VitalsWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: VitalsEntry

    var body: some View {
        content
            .containerBackground(.fill.tertiary, for: .widget)
    }

    @ViewBuilder
    private var content: some View {
        if let pc = entry.pc {
            switch family {
            case .accessoryCircular: circular(pc)
            case .accessoryInline: Text(inline(pc))
            case .accessoryRectangular: rectangular(pc)
            case .systemLarge: large(pc)
            default: surface(pc)
            }
        } else {
            empty
        }
    }

    private var empty: some View {
        VStack(spacing: 4) {
            Image(systemName: "desktopcomputer").foregroundStyle(.secondary)
            Text(L("widget_empty")).font(.caption).foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
    }

    /// Small and medium: the chosen reading carries, and the others stay visible
    /// underneath, so choosing one never hides the rest of the picture.
    private func surface(_ pc: SharedPc) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            header(pc)
            reading(label(entry.metric), value(entry.metric, pc), colour(entry.metric))
            HStack(spacing: 10) {
                ForEach(otherMetrics, id: \.self) { metric in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(label(metric)).font(.caption2).foregroundStyle(.secondary)
                        Text(short(metric, pc)).font(.caption.weight(.semibold).monospacedDigit())
                    }
                }
            }
        }
    }

    /// Large: every reading the snapshot carries, which is what the review asked
    /// for when it called the widget thin.
    private func large(_ pc: SharedPc) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            header(pc)
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                reading(label(.cpu), Format.percentCompact(pc.cpuPercent), Palette.cpu)
                reading(label(.memory), Format.percentCompact(pc.memoryPercent), Palette.memory)
                reading(label(.temperature), Format.celsius(pc.tempC), Palette.thermal)
            }
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                reading(label(.disk), Format.percentCompact(pc.diskPercent), Palette.disk)
                reading(label(.network), Format.rate(pc.networkRxBps), Palette.network)
                reading(
                    label(.alerts), Format.count(pc.alerts),
                    pc.alerts > 0 ? Palette.warn : Palette.ok)
            }
            Divider()
            HStack(spacing: 14) {
                detail(L("cpu_processes"), Format.count(pc.processCount))
                detail(L("cpu_uptime"), Format.duration(pc.uptimeSecs))
            }
        }
    }

    private func header(_ pc: SharedPc) -> some View {
        HStack(spacing: 4) {
            Circle().fill(colour(pc)).frame(width: 8, height: 8)
            Text(pc.label).font(.caption.weight(.semibold)).lineLimit(1)
            Spacer(minLength: 0)
            if !pc.live {
                Text(L("widget_stale")).font(.caption2).foregroundStyle(.secondary)
            }
        }
    }

    private func reading(_ label: String, _ value: String, _ colour: Color) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(colour)
        }
    }

    private func detail(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.caption.monospacedDigit())
        }
    }

    private func rectangular(_ pc: SharedPc) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(pc.label).font(.caption.weight(.semibold)).lineLimit(1)
            Text(inline(pc)).font(.caption2).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func circular(_ pc: SharedPc) -> some View {
        // An unmeasured reading is the dash, not a gauge drawn at zero.
        if let percent = fraction(entry.metric, pc) {
            Gauge(value: min(1, max(0, percent / 100))) {
                Text(label(entry.metric))
            } currentValueLabel: {
                Text(short(entry.metric, pc)).font(.caption2.monospacedDigit())
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .tint(colour(entry.metric))
        } else {
            Text(Format.dash).font(.caption2.weight(.semibold))
        }
    }

    private func inline(_ pc: SharedPc) -> String {
        "\(pc.label) · \(label(entry.metric)) \(short(entry.metric, pc))"
    }

    /// The readings the small and medium families show beside the chosen one:
    /// the other two percentages, so the widget is never a single number.
    private var otherMetrics: [HeadlineMetric] {
        let defaults: [HeadlineMetric] = [.cpu, .memory, .disk]
        return Array(defaults.filter { $0 != entry.metric }.prefix(2))
    }

    private func label(_ metric: HeadlineMetric) -> String {
        switch metric {
        case .cpu: return L("metric_cpu")
        case .memory: return L("metric_memory_short")
        case .disk: return L("metric_disk")
        case .network: return L("metric_network")
        case .temperature: return L("metric_temp")
        case .alerts: return L("widget_alerts")
        }
    }

    private func value(_ metric: HeadlineMetric, _ pc: SharedPc) -> String {
        switch metric {
        case .cpu: return Format.percentCompact(pc.cpuPercent)
        case .memory: return Format.percentCompact(pc.memoryPercent)
        case .disk: return Format.percentCompact(pc.diskPercent)
        case .network: return Format.rate(pc.networkRxBps)
        case .temperature: return Format.celsius(pc.tempC)
        case .alerts: return Format.count(pc.alerts)
        }
    }

    /// A compact form for the families with room for a few characters: a
    /// temperature keeps its degree sign, and an unmeasured reading is the same
    /// em dash throughout rather than a plausible-looking zero.
    private func short(_ metric: HeadlineMetric, _ pc: SharedPc) -> String {
        switch metric {
        case .temperature: return Format.celsius(pc.tempC)
        case .alerts: return Format.count(pc.alerts)
        default: return value(metric, pc)
        }
    }

    /// The share a gauge can draw, or nil when the reading is not a share: the
    /// circular family then shows the dash rather than a full pump.
    private func fraction(_ metric: HeadlineMetric, _ pc: SharedPc) -> Double? {
        switch metric {
        case .cpu: return pc.cpuPercent
        case .memory: return pc.memoryPercent
        case .disk: return pc.diskPercent
        default: return nil
        }
    }

    private func colour(_ metric: HeadlineMetric) -> Color {
        switch metric {
        case .cpu: return Palette.cpu
        case .memory: return Palette.memory
        case .disk: return Palette.disk
        case .network: return Palette.network
        case .temperature: return Palette.thermal
        case .alerts: return Palette.warn
        }
    }

    /// The dot reflects the PC's state, not a colour per metric.
    private func colour(_ pc: SharedPc) -> Color {
        if pc.alerts > 0 { return Palette.warn }
        return pc.live ? Palette.ok : .secondary
    }
}

@main
struct VitalsWidgetBundle: WidgetBundle {
    var body: some Widget { VitalsWidget() }
}

struct VitalsWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "VitalsWidget", provider: VitalsProvider()) { entry in
            VitalsWidgetView(entry: entry)
        }
        .configurationDisplayName(L("widget_title"))
        .description(L("widget_description"))
        .supportedFamilies([
            .systemSmall, .systemMedium, .systemLarge,
            .accessoryCircular, .accessoryRectangular, .accessoryInline,
        ])
    }
}

/// The metric colours of Design.swift, which this target does not compile.
enum Palette {
    static let cpu = Color(red: 0x00 / 255, green: 0x88 / 255, blue: 0xF2 / 255)
    static let memory = Color(red: 0x00 / 255, green: 0xB6 / 255, blue: 0x67 / 255)
    static let disk = Color(red: 0x8E / 255, green: 0x6B / 255, blue: 0xF2 / 255)
    static let network = Color(red: 0x00 / 255, green: 0xA6 / 255, blue: 0xC8 / 255)
    static let thermal = Color(red: 0xF6 / 255, green: 0x72 / 255, blue: 0x2B / 255)
    static let ok = Color(red: 0x1E / 255, green: 0xAB / 255, blue: 0x53 / 255)
    static let warn = Color(red: 0xE8 / 255, green: 0x9D / 255, blue: 0x00 / 255)
}
