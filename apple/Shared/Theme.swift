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

/// The checkbox at the start of a row: SharedUI's `CheckCircle` drawn square, because Cauldron's checkboxes are square
/// (redesign B). Same ring, fill and tick as `CheckCircle`: a line-coloured ring, filled with the done colour and a
/// tick in `onDone` once done.
struct CheckMark: View {
    var done: Bool
    var size: CGFloat = CheckCircle.size

    private var box: RoundedRectangle { RoundedRectangle(cornerRadius: Radius.small, style: .continuous) }

    var body: some View {
        ZStack {
            box.strokeBorder(ThemeColor.line, lineWidth: CheckCircle.ringWidth).opacity(done ? 0 : 1)
            box.fill(ThemeColor.done).opacity(done ? 1 : 0)
            // Sized to the box, not to a text style: the tick is half the box at every text size.
            Image(systemName: "checkmark").resizable().scaledToFit().fontWeight(.bold)
                .frame(width: size * 0.5, height: size * 0.5).foregroundStyle(ThemeColor.onDone)
                .opacity(done ? 1 : 0)
        }
        .frame(width: size, height: size)
        .animation(Motion.press, value: done)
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
