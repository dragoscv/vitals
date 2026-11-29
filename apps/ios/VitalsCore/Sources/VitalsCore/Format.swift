// Number formatting, identical in shape to Android's Format.kt and the
// desktop's formatters: every function takes an optional and returns an em
// dash for nil. An unmeasured reading is "—" on every surface, never "0".
// Decimals follow the locale, so Romanian shows "12,5 GB".

import Foundation

public enum Format {
    public static let dash = "\u{2014}"

    /// The day/hour/minute suffixes `duration` joins. The app builds these from
    /// the string catalog so the units are translated; the default keeps the
    /// compact "1d 1h" the other surfaces and the tests use.
    public struct DurationUnits: Sendable, Equatable {
        public let day: String
        public let hour: String
        public let minute: String

        public init(day: String = "d", hour: String = "h", minute: String = "m") {
            self.day = day
            self.hour = hour
            self.minute = minute
        }

        public static let compact = DurationUnits()
    }

    static func one(_ v: Double, _ locale: Locale) -> String {
        v.formatted(.number.precision(.fractionLength(1)).locale(locale))
    }

    static func rounded(_ v: Double) -> Int? {
        v.isFinite ? Int(v.rounded()) : nil
    }

    /// NaN or infinity (a ratio over a zero total) is unmeasured, not a number.
    public static func percent(_ v: Double?) -> String {
        guard let v, let r = rounded(v) else { return dash }
        return "\(r) %"
    }

    public static func percentCompact(_ v: Double?) -> String {
        guard let v, let r = rounded(v) else { return dash }
        return "\(r)%"
    }

    public static func celsius(_ v: Double?) -> String {
        guard let v, let r = rounded(v) else { return dash }
        return "\(r) °C"
    }

    public static func watts(_ v: Double?, locale: Locale = .current) -> String {
        guard let v, v.isFinite else { return dash }
        return abs(v) < 10 ? "\(one(v, locale)) W" : "\(Int(v.rounded())) W"
    }

    public static func rpm(_ v: Int?) -> String {
        guard let v else { return dash }
        return "\(v) RPM"
    }

    /// A whole-number count (processes, threads). Absent is an em dash, never 0.
    public static func count(_ v: Int?) -> String {
        guard let v else { return dash }
        return "\(v)"
    }

    public static func volts(_ v: Double?, locale: Locale = .current) -> String {
        guard let v, v.isFinite else { return dash }
        return "\(v.formatted(.number.precision(.fractionLength(2)).locale(locale))) V"
    }

    public static func ghz(_ hz: Int64?, locale: Locale = .current) -> String {
        guard let hz else { return dash }
        return "\(one(Double(hz) / 1e9, locale)) GHz"
    }

    /// Binary units, as the desktop uses: 1 GB = 1024³ bytes.
    public static func bytes(_ b: Int64?, locale: Locale = .current) -> String {
        guard let b else { return dash }
        let units = ["B", "KB", "MB", "GB", "TB", "PB"]
        var v = Double(b)
        var i = 0
        while abs(v) >= 1024, i < units.count - 1 {
            v /= 1024
            i += 1
        }
        return (i == 0 || abs(v) >= 100) ? "\(Int(v.rounded())) \(units[i])" : "\(one(v, locale)) \(units[i])"
    }

    public static func rate(_ bps: Int64?, locale: Locale = .current) -> String {
        guard let bps else { return dash }
        return "\(bytes(bps, locale: locale))/s"
    }

    public static func duration(_ secs: Int64?, units: DurationUnits = .compact) -> String {
        guard let secs else { return dash }
        let d = secs / 86_400
        let h = (secs % 86_400) / 3_600
        let m = (secs % 3_600) / 60
        if d > 0 { return "\(d)\(units.day) \(h)\(units.hour)" }
        if h > 0 { return "\(h)\(units.hour) \(m)\(units.minute)" }
        return "\(m)\(units.minute)"
    }

    /// A sensor line's value, by its unit key.
    public static func sensor(unit: String, value: Double, locale: Locale = .current) -> String {
        switch unit {
        case "temperature": celsius(value)
        case "power": watts(value, locale: locale)
        case "voltage": volts(value, locale: locale)
        case "fanSpeed": rpm(rounded(value))
        case "charge", "percent": percent(value)
        default: one(value, locale)
        }
    }
}

/// Warn / danger bands, the same thresholds as Android's Palette and the desktop.
public enum Level: Sendable, Equatable {
    case unknown, ok, warn, danger

    static func band(_ v: Double?, warn: Double, danger: Double) -> Level {
        guard let v, v.isFinite else { return .unknown }
        if v >= danger { return .danger }
        if v >= warn { return .warn }
        return .ok
    }

    public static func cpu(_ percent: Double?) -> Level { band(percent, warn: 85, danger: 95) }
    public static func memory(_ percent: Double?) -> Level { band(percent, warn: 85, danger: 95) }
    public static func cpuTemp(_ c: Double?) -> Level { band(c, warn: 85, danger: 95) }
    public static func gpuTemp(_ c: Double?) -> Level { band(c, warn: 80, danger: 90) }
    public static func diskTemp(_ c: Double?) -> Level { band(c, warn: 55, danger: 65) }
}

public enum Readings {
    /// The busiest GPU is the one worth a ring (Android Readings.kt).
    public static func primaryGpu(_ s: SystemMetrics) -> GpuMetrics? {
        s.gpus.max { ($0.utilization ?? -1) < ($1.utilization ?? -1) }
    }

    /// Hottest CPU/GPU reading for the "Temp" ring; nil when none is measured.
    public static func hottest(_ s: SystemMetrics) -> Double? {
        ([s.cpu.temperature] + s.gpus.map(\.temperature)).compactMap { $0 }.max()
    }

    /// The drive a widget talks about when it has room for one: the largest,
    /// which is the system volume on every machine this app has seen. Picking
    /// it by size rather than by name keeps the choice out of localisation.
    public static func primaryDisk(_ s: SystemMetrics) -> DiskMetrics? {
        s.disks.max { $0.total < $1.total }
    }

    /// The used share of that drive. nil when nothing is measured, so a machine
    /// that reports no disks stays an em dash rather than reading as empty.
    public static func primaryDiskUsedPercent(_ s: SystemMetrics) -> Double? {
        guard let disk = primaryDisk(s), disk.total > 0 else { return nil }
        return Double(disk.total - disk.free) / Double(disk.total) * 100
    }

    /// Bytes per second over every adapter, summed: a widget shows what the
    /// machine is passing, not which card it went through. nil (not 0) when no
    /// adapter is measured, and the adapter's name, address and MAC never leave
    /// the phone — only these two numbers do.
    public static func networkRxBps(_ s: SystemMetrics) -> Int64? {
        s.networks.isEmpty ? nil : s.networks.reduce(0) { $0 + $1.rx }
    }

    public static func networkTxBps(_ s: SystemMetrics) -> Int64? {
        s.networks.isEmpty ? nil : s.networks.reduce(0) { $0 + $1.tx }
    }
}
