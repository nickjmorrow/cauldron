import SwiftUI
#if !os(watchOS)
import SharedUI

/// Cauldron's palette as plain colours, for the views the Watch shares (below) and for places outside a view's
/// environment (a bar's background). The values are SharedUI's `.cauldron` theme; screens use `ThemeColor` roles.
/// The Watch can't link SharedUI, so it has its own copy in Watch/WatchTheme.swift.
enum Theme {
    static let bg = SharedTheme.cauldron.color(.background)
    static let surface = SharedTheme.cauldron.color(.card)
    static let raised = SharedTheme.cauldron.color(.raised)
    static let line = SharedTheme.cauldron.color(.line)
    static let fg = SharedTheme.cauldron.color(.text)
    static let muted = SharedTheme.cauldron.color(.dim)
    static let sun = SharedTheme.cauldron.color(.accent)
    static let sunInk = SharedTheme.cauldron.color(.onAccent)
    static let bad = SharedTheme.cauldron.color(.danger)
}
#endif

/// The checkbox at the start of a row: a filled brass box with a tick when done, a quiet outlined box when not.
struct CheckMark: View {
    var done: Bool
    var size: CGFloat = 26

    private var box: RoundedRectangle { RoundedRectangle(cornerRadius: size * 0.24, style: .continuous) }

    var body: some View {
        ZStack {
            box.strokeBorder(done ? Theme.sun : Theme.muted.opacity(0.7), lineWidth: 1.5)
            if done {
                box.fill(Theme.sun)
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

/// "for Stuffing": the meals or other reasons an item is bought for, as a small brass tag.
struct MealTag: View {
    var meals: [String]

    var body: some View {
        Text(meals.joined(separator: ", "))
            .font(.caption.weight(.medium))
            .lineLimit(1)
            .foregroundStyle(Theme.sun)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(Theme.sun.opacity(0.12), in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.sun.opacity(0.35), lineWidth: 1))
            .accessibilityLabel("For " + meals.joined(separator: ", "))
    }
}

/// The small "looking up its aisle" note shown while the server asks Claude.
struct LookingNote: View {
    var body: some View {
        HStack(spacing: 6) { ProgressView().controlSize(.mini); Text("Finding its aisle…") }
            .font(.caption).foregroundStyle(Theme.muted)
    }
}
