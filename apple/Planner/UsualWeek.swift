import SharedUI
import SwiftUI

/// One ingredient of the usual week: a tick for "at home", its name with a week's amount and the meals it's for,
/// then Add (puts it on the list for those meals) or "On the list". Touch and hold (right-click on the Mac) to mark
/// it as rarely running out, or back.
struct UsualRow: View {
    var item: UsualItem
    var onHave: (Bool) -> Void
    var onAdd: () -> Void
    var onRarely: (Bool) -> Void

    private var detail: String {
        var parts = item.stapleId == nil ? ["\(item.amount) a week", item.forMeals] : [item.amount.isEmpty ? "Staple" : item.amount]
        if item.rarelyRunsOut { parts.append(item.nextCheckText.map { "rarely runs out, next check \($0)" } ?? "rarely runs out") }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        ListRowFrame {
            Button { onHave(!item.have) } label: {
                CheckBoxMark(isOn: item.have).frame(width: Target.minimum, height: Target.minimum).contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(item.have ? "\(item.name) is at home; take the tick back" : "\(item.name) is at home")
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text(item.name)
                    .textRole(.callout)
                    .foregroundStyle(item.have ? ThemeColor.faint : ThemeColor.text)
                    .strikethrough(item.have, color: Theme.faint)
                Text(detail).textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(3)
            }
            .padding(.vertical, Space.s)
            Spacer(minLength: Space.s)
            if item.onList {
                Chip("On the list", tone: .done)
            } else if !item.have {
                Button("Add", action: onAdd)
                    .buttonStyle(.secondary(fills: false))
                    .accessibilityLabel("Add \(item.name) to the list")
            }
        }
        .contextMenu {
            if item.rarelyRunsOut {
                Button("Check every week", systemImage: "calendar") { onRarely(false) }
            } else {
                Button("Rarely runs out", systemImage: "calendar.badge.clock") { onRarely(true) }
            }
        }
        .accessibilityAction(named: item.rarelyRunsOut ? "Check every week" : "Rarely runs out") { onRarely(!item.rarelyRunsOut) }
    }
}

/// "Add all unticked (5)": asks first, then puts every unticked item due this week on the list in one go.
struct AddAllUnticked: View {
    var count: Int
    var add: () -> Void
    @State private var asking = false

    var body: some View {
        // Shown even when there's nothing to add, so it's always in the same place.
        Button(count > 0 ? "Add all unticked (\(count))" : "Nothing to add") { asking = true }
            .buttonStyle(.primary)
            .disabled(count == 0)
            .confirmationDialog("Put all \(count) unticked items on the list?", isPresented: $asking, titleVisibility: .visible) {
                Button("Add \(count) items", action: add)
                Button("Cancel", role: .cancel) {}
            }
    }
}
