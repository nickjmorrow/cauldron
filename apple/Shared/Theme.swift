import SharedUI
import SwiftUI

/// Cauldron's palette as plain colours, for the calls that need a `Color` (a bar's background, a strikethrough).
/// The values are SharedUI's `.cauldron` theme; views use `ThemeColor` roles.
enum Theme {
    static let bg = SharedTheme.cauldron.color(.background)
    static let raised = SharedTheme.cauldron.color(.raised)
    static let line = SharedTheme.cauldron.color(.line)
    static let muted = SharedTheme.cauldron.color(.dim)
    static let sun = SharedTheme.cauldron.color(.accent)
    static let sunInk = SharedTheme.cauldron.color(.onAccent)
    static let faint = SharedTheme.cauldron.color(.faint)
}

/// The small "looking up its aisle" note shown while the server asks Claude.
struct LookingNote: View {
    var body: some View {
        HStack(spacing: Space.xs) { ProgressView().controlSize(.mini); Text("Finding its aisle…") }
            .textRole(.caption).foregroundStyle(ThemeColor.dim)
    }
}
