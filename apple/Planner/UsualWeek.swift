import SharedUI
import SwiftUI

/// One ingredient of the usual week: a tick for "at home", its name with a week's amount and the meals it's for,
/// then Add (puts it on the list for those meals) or "On the list", then the "Rarely runs out" switch (one tap; touch
/// and hold or right-click does it too).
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

    var body: some View { row }

    private var nameAndDetail: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text(item.name)
                .textRole(.callout)
                .foregroundStyle(item.have ? ThemeColor.faint : ThemeColor.text)
                .strikethrough(item.have, color: Theme.faint)
            Text(detail).textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(3)
        }
        .padding(.vertical, Space.s)
    }

    private var row: some View {
        ListRowFrame {
            Button { onHave(!item.have) } label: {
                CheckBoxMark(isOn: item.have).frame(width: Target.minimum, height: Target.minimum).contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(item.have ? "\(item.name) is at home; take the tick back" : "\(item.name) is at home")
            nameAndDetail
            Spacer(minLength: Space.s)
            if item.onList {
                Chip("On the list", tone: .done)
            } else if !item.have {
                Button("Add", action: onAdd)
                    .buttonStyle(.secondary(fills: false))
                    .accessibilityLabel("Add \(item.name) to the list")
            }
            RarelyToggle(name: item.name, isOn: item.rarelyRunsOut) { onRarely(!item.rarelyRunsOut) }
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

/// The "Rarely runs out" switch at a row's trailing edge, one tap. On the Mac it says so in words beside the symbol
/// ("Rarely runs out", "Rarely runs out ✓" when on); on iPhone, where rows are narrow, it's the symbol on a square,
/// filled with a tick when on, with the words for VoiceOver. `compact`: a Mac one-line row (To buy), drawn quieter.
struct RarelyToggle: View {
    var name: String
    var isOn: Bool
    var compact = false
    var toggle: () -> Void

    private var words: String { isOn ? "Rarely runs out ✓" : "Rarely runs out" }

    var body: some View {
        control
            .help(isOn ? "Rarely runs out: checked every 4 weeks. Click to check it every week" : "Rarely runs out? Click to check it only every 4 weeks")
            .accessibilityLabel("\(name) rarely runs out")
            .accessibilityValue(isOn ? "on, checked every 4 weeks" : "off, checked every week")
            .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    @ViewBuilder private var control: some View {
        #if os(macOS)
            if compact {
                Button(action: toggle) {
                    Label { Text(words) } icon: { RarelySymbol(isOn: isOn) }
                        .textRole(.footnote)
                        .foregroundStyle(isOn ? AnyShapeStyle(ThemeColor.accent.onField) : AnyShapeStyle(ThemeColor.dim))
                        .lineLimit(1)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                .fixedSize()
            } else {
                Button(action: toggle) { Label { Text(words) } icon: { RarelySymbol(isOn: isOn) } }
                    .buttonStyle(.secondary(fills: isOn))
                    .fixedSize()
            }
        #else
            Button(action: toggle) { RarelySymbol(isOn: isOn) }
                .buttonStyle(.icon(prominent: isOn))
        #endif
    }
}

/// A calendar with a clock when off (checked every week), with a tick when on (checked only every few weeks).
struct RarelySymbol: View {
    var isOn: Bool
    var body: some View {
        Image(systemName: isOn ? "calendar.badge.checkmark" : "calendar.badge.clock").accessibilityHidden(true)
    }
}
