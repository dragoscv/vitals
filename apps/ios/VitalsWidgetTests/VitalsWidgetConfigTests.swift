// A gate on the widget's configurability, not just on its compiling.
//
// App Store review rejected iOS 1.3.0 under guideline 4.4 — "there are
// insufficient features or functionality in your widgets" — and the widget was
// rebuilt in answer: aimable at one machine, led by one reading, with a large
// family that shows every reading at once. Nothing pinned that. Only the fact
// that the widget compiled was checked, so a later edit could quietly take the
// configuration away again and no gate would notice. These tests are the gate.
//
// How each fact is pinned is stated on the test that pins it. The whole widget
// cannot be imported: an app extension's module is not a test dependency, so
// `VitalsWidgetIntent.swift` is compiled *into* this target (see project.yml)
// and read at the type level. `VitalsWidget.swift` cannot be, because it puts
// `@main` on the widget bundle and a test bundle may not carry a second entry
// point; its family list is therefore read from the file, with comments and
// string literals stripped first, which is the strongest check WidgetKit
// allows — `supportedFamilies` has no runtime accessor.

import AppIntents
import XCTest

/// Why a source-level check could not be made: the file to read, or the shape
/// it should have, was not found. Thrown so the test fails loudly rather than
/// passing on an empty result.
private enum WidgetSourceError: Error, CustomStringConvertible {
    case unreadable(path: String, underlying: Error)
    case noSupportedFamilies(path: String)

    var description: String {
        switch self {
        case let .unreadable(path, underlying):
            return "could not read \(path): \(underlying)"
        case let .noSupportedFamilies(path):
            return "\(path) declares no .supportedFamilies([…]) — a widget with a fixed "
                + "configuration is not configurable"
        }
    }
}

final class VitalsWidgetConfigTests: XCTestCase {
    /// The six readings the widget can lead with, exactly.
    ///
    /// Read from the compiled type: `AppEnum` refines `CaseIterable`, so
    /// `allCases` is the real list the system offers, not the file's. A seventh
    /// case, a renamed one or a changed raw value fails here.
    func testTheWidgetOffersExactlyTheSixReviewedMetrics() {
        XCTAssertEqual(
            HeadlineMetric.allCases.count, 6,
            "review 4.4 rejected a widget with too little in it; it must keep offering six readings")
        XCTAssertEqual(
            Set(HeadlineMetric.allCases.map { $0.rawValue }),
            ["cpu", "memory", "disk", "network", "temperature", "alerts"],
            "the raw values are the AppEnum cases the review saw")
    }

    /// The intent is genuinely configurable: each choice is a `@Parameter`, not
    /// a fixed property.
    ///
    /// `@Parameter` is a property wrapper, so the stored property is `_pc` /
    /// `_metric` and its value is an `IntentParameter`. Freeze the widget on one
    /// machine or one reading by removing the wrapper and the label loses its
    /// underscore — this fails. Read from the compiled type via `Mirror`.
    func testTheIntentIsConfigurableWithOneParameterPerChoice() {
        let children = Array(Mirror(reflecting: VitalsWidgetIntent()).children)
        let labels = Set(children.compactMap { $0.label })

        XCTAssertTrue(
            labels.contains("_pc"),
            "the machine parameter is gone — the widget can no longer be aimed at one PC")
        XCTAssertTrue(
            labels.contains("_metric"),
            "the metric parameter is gone — the widget can no longer lead with a chosen reading")

        // A property wrapper on its own is not enough; it must be AppIntents'.
        for child in children {
            let type = String(describing: type(of: child.value))
            XCTAssertTrue(
                type.contains("IntentParameter"),
                "\(child.label ?? "?") is a \(type), not an IntentParameter")
        }
    }

    /// The families the review asked for: a large one that shows the whole
    /// picture, and at least one accessory family for the Lock Screen / Smart
    /// Stack. Both are read from `VitalsWidget.swift` as source, because it
    /// cannot be compiled here (it carries `@main`) and `supportedFamilies` has
    /// no runtime accessor to ask. Comments and string literals are stripped
    /// first, so neither prose nor a label string can stand in for a family.
    func testTheWidgetDeclaresTheLargeAndAccessoryFamilies() throws {
        let families = try declaredSupportedFamilies()

        XCTAssertTrue(
            families.contains(".systemLarge"),
            "the large family is gone — it is the one that shows every reading at once, "
                + "the answer to 4.4; found \(families)")
        XCTAssertTrue(
            families.contains { $0.hasPrefix(".accessory") },
            "no accessory family remains — the Lock Screen and Smart Stack placements are gone; "
                + "found \(families)")
    }

    // MARK: - Reading VitalsWidget.swift as source

    /// The argument list of `.supportedFamilies([…])` in `VitalsWidget.swift`.
    private func declaredSupportedFamilies() throws -> [String] {
        // #filePath is absolute and baked at compile time; on the runner and
        // locally it is …/apps/ios/VitalsWidgetTests/<this file>, so the widget
        // is two directories up and across.
        let widgetURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("VitalsWidget/VitalsWidget.swift")

        let source: String
        do {
            source = try String(contentsOf: widgetURL, encoding: .utf8)
        } catch {
            throw WidgetSourceError.unreadable(path: widgetURL.path, underlying: error)
        }

        let code = Self.strippingCommentsAndStrings(source)

        guard let call = code.range(of: ".supportedFamilies("),
              let open = code[call.upperBound...].firstIndex(of: "["),
              let close = code[open...].firstIndex(of: "]")
        else {
            throw WidgetSourceError.noSupportedFamilies(path: widgetURL.path)
        }

        return code[code.index(after: open)..<close]
            .split(whereSeparator: { $0 == "," || $0 == " " || $0 == "\n" || $0 == "\t" })
            .map(String.init)
            .filter { $0.hasPrefix(".") }
    }

    /// `source` with every comment and every string literal removed, so what
    /// remains is only code. Block comments nest in Swift, and a `//` inside a
    /// string is not a comment, so this is a small scanner rather than a regex.
    private static func strippingCommentsAndStrings(_ source: String) -> String {
        let chars = Array(source)
        var out = ""
        out.reserveCapacity(chars.count)
        var i = 0

        while i < chars.count {
            let c = chars[i]

            if c == "/", i + 1 < chars.count, chars[i + 1] == "/" {
                while i < chars.count, chars[i] != "\n" { i += 1 }
                continue
            }

            if c == "/", i + 1 < chars.count, chars[i + 1] == "*" {
                var depth = 1
                i += 2
                while i < chars.count, depth > 0 {
                    if chars[i] == "/", i + 1 < chars.count, chars[i + 1] == "*" {
                        depth += 1
                        i += 2
                    } else if chars[i] == "*", i + 1 < chars.count, chars[i + 1] == "/" {
                        depth -= 1
                        i += 2
                    } else {
                        i += 1
                    }
                }
                continue
            }

            if c == "\"" {
                i += 1
                let multiline = i + 1 < chars.count && chars[i] == "\"" && chars[i + 1] == "\""
                if multiline { i += 2 }
                while i < chars.count {
                    if chars[i] == "\\" {
                        i += 2
                        continue
                    }
                    if multiline {
                        if chars[i] == "\"", i + 2 < chars.count, chars[i + 1] == "\"",
                           chars[i + 2] == "\"" {
                            i += 3
                            break
                        }
                    } else if chars[i] == "\"" {
                        i += 1
                        break
                    }
                    i += 1
                }
                out.append(" ") // a string literal is never a family
                continue
            }

            out.append(c)
            i += 1
        }

        return out
    }
}
