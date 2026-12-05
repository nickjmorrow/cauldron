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
    static let done = SharedTheme.cauldron.color(.done)
    static let faint = SharedTheme.cauldron.color(.faint)
}

/// The checkbox at the start of a row: a filled green box with a tick when done, a quiet outlined box when not.
struct CheckMark: View {
    var done: Bool
    var size: CGFloat = 22

    private var box: RoundedRectangle { RoundedRectangle(cornerRadius: Radius.small, style: .continuous) }

    var body: some View {
        ZStack {
            box.strokeBorder(done ? Theme.done : Theme.muted, lineWidth: 1.5)
            if done {
                box.fill(Theme.done)
                // Sized to the box, not to a text style: the tick is half the box at every text size.
                Image(systemName: "checkmark").resizable().scaledToFit().fontWeight(.bold)
                    .frame(width: size * 0.5, height: size * 0.5).foregroundStyle(Theme.sunInk)
            }
        }
        .frame(width: size, height: size)
        // The whole box takes the click. Without this only the drawn outline does: on the Mac a click in the middle
        // of an unchecked box did nothing.
        .contentShape(Rectangle())
    }
}

/// The small "looking up its aisle" note shown while the server asks Claude.
struct LookingNote: View {
    var body: some View {
        HStack(spacing: Space.xs) { ProgressView().controlSize(.mini); Text("Finding its aisle…") }
            .textRole(.caption).foregroundStyle(ThemeColor.dim)
    }
}
