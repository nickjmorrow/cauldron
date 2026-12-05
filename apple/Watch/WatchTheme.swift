import SwiftUI

// swiftlint:disable shared_ui_color_literal

/// Cauldron's palette on the Watch: the same values as SharedUI's `.cauldron` theme (which the iPhone and Mac apps
/// read through Shared/Theme.swift). SharedUI has no watchOS build, so the Watch keeps the numbers.
enum Theme {
    static let bg = Color(red: 0.097, green: 0.036, blue: 0.036)
    static let raised = Color(red: 0.195, green: 0.102, blue: 0.098)
    static let fg = Color(red: 0.938, green: 0.899, blue: 0.822)
    static let muted = Color(red: 0.74, green: 0.669, blue: 0.59)
    static let sun = Color(red: 0.851, green: 0.694, blue: 0.398)
    static let sunInk = Color(red: 0.147, green: 0.054, blue: 0.056)

    /// The corner of a list row on the Watch.
    static let rowRadius: CGFloat = 14
}

// swiftlint:enable shared_ui_color_literal
