// What the user can say about the widget: which machine it watches and which
// reading it leads with.
//
// Both exist because App Store review rejected iOS 1.3.0 under 4.4 - "there are
// insufficient features or functionality in your widgets" - and a widget that
// cannot be aimed at anything is part of what that sentence describes. The list
// of machines is the snapshot's own list, so the widget can only ever offer a PC
// the app has already paired and published; it holds no token and no address.

import AppIntents
import VitalsCore

/// The reading the widget shows large. The others stay visible in a compact
/// row, so choosing one never hides the rest of the picture.
enum HeadlineMetric: String, AppEnum {
    case cpu, memory, disk, network, temperature, alerts

    static var typeDisplayRepresentation: TypeDisplayRepresentation {
        TypeDisplayRepresentation(name: LocalizedStringResource("widget_metric_name"))
    }

    static var caseDisplayRepresentations: [HeadlineMetric: DisplayRepresentation] {
        [
            .cpu: DisplayRepresentation(title: LocalizedStringResource("metric_cpu")),
            .memory: DisplayRepresentation(title: LocalizedStringResource("metric_memory_short")),
            .disk: DisplayRepresentation(title: LocalizedStringResource("metric_disk")),
            .network: DisplayRepresentation(title: LocalizedStringResource("metric_network")),
            .temperature: DisplayRepresentation(title: LocalizedStringResource("metric_temp")),
            .alerts: DisplayRepresentation(title: LocalizedStringResource("widget_alerts")),
        ]
    }
}

/// A machine the widget can be pointed at. Only the pairing's id and label,
/// exactly like every other surface that leaves the phone.
struct PcEntity: AppEntity, Identifiable {
    static var typeDisplayRepresentation: TypeDisplayRepresentation {
        TypeDisplayRepresentation(name: LocalizedStringResource("widget_pc_name"))
    }

    // `let`, not `var`: Swift 6 strict concurrency refuses stored static state
    // that can change. The unsigned iPhone build in CI failed on this line and
    // the two below it (2026-11-29), while a computed `static var` like the
    // display representations above is fine. Every one of these is a get-only
    // protocol requirement, so a constant satisfies it.
    static let defaultQuery = PcQuery()

    let id: String
    let label: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(label)")
    }
}

struct PcQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [PcEntity] {
        Self.all().filter { identifiers.contains($0.id) }
    }

    func suggestedEntities() async throws -> [PcEntity] {
        Self.all()
    }

    func defaultResult() async -> PcEntity? {
        Self.all().first
    }

    /// The snapshot the app writes, so the choices are the machines the user
    /// actually has, in the order the app lists them.
    private static func all() -> [PcEntity] {
        (SharedSnapshotStore.load()?.pcs ?? []).map { PcEntity(id: $0.id, label: $0.label) }
    }
}

struct VitalsWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "widget_title"
    static let description = IntentDescription("widget_description")

    @Parameter(title: LocalizedStringResource("widget_pc_name"))
    var pc: PcEntity?

    @Parameter(title: LocalizedStringResource("widget_metric_name"))
    var metric: HeadlineMetric?
}
