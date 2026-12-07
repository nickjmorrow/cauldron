import SharedUI
import SwiftUI

/// One ingredient of the usual week: a tick for "at home", its name with a week's amount and the meals it's for,
/// then Add (puts it on the list for those meals) or "On the list", then the "Rarely runs out" switch (one tap; touch
/// and hold or right-click does it too). `marking`: the "Mark rarely" pass, where a tap anywhere on the row flips
/// `rarely` (the pass's choice, sent on Done) and the rest of the row is quiet.
struct UsualRow: View {
    var item: UsualItem
    var marking = false
    var rarely: Bool?
    var onHave: (Bool) -> Void
    var onAdd: () -> Void
    var onRarely: (Bool) -> Void

    private var isRarely: Bool { rarely ?? item.rarelyRunsOut }

    private var detail: String {
        var parts = item.stapleId == nil ? ["\(item.amount) a week", item.forMeals] : [item.amount.isEmpty ? "Staple" : item.amount]
        if item.rarelyRunsOut { parts.append(item.nextCheckText.map { "rarely runs out, next check \($0)" } ?? "rarely runs out") }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        if marking {
            Button { onRarely(!isRarely) } label: {
                ListRowFrame {
                    nameAndDetail.padding(.leading, Space.m)
                    Spacer(minLength: Space.s)
                    RarelyMark(isOn: isRarely)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(item.name)
            .accessibilityValue(isRarely ? "rarely runs out" : "checked every week")
            .accessibilityAddTraits(isRarely ? .isSelected : [])
        } else {
            row
        }
    }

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

/// The "Rarely runs out" switch at a row's trailing edge, one tap: drawn filled with a tick when on (checked every 4
/// weeks), plain when off.
struct RarelyToggle: View {
    var name: String
    var isOn: Bool
    var compact = false
    var toggle: () -> Void

    var body: some View {
        Group {
            if compact {
                // A one-line Mac row: the symbol alone, in the accent when on.
                Button(action: toggle) {
                    RarelySymbol(isOn: isOn)
                        .foregroundStyle(isOn ? AnyShapeStyle(ThemeColor.accent.onField) : AnyShapeStyle(ThemeColor.dim))
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
            } else {
                Button(action: toggle) { RarelySymbol(isOn: isOn) }
                    .buttonStyle(.icon(prominent: isOn))
            }
        }
        .help(isOn ? "Rarely runs out: checked every 4 weeks. Click to check it every week" : "Rarely runs out? Click to check it only every 4 weeks")
        .accessibilityLabel("\(name) rarely runs out")
        .accessibilityValue(isOn ? "on, checked every 4 weeks" : "off, checked every week")
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// The pass's mark for one row: the same symbol, filled when chosen.
struct RarelyMark: View {
    var isOn: Bool
    var body: some View {
        RarelySymbol(isOn: isOn)
            .textRole(.callout, weight: .semibold)
            .foregroundStyle(isOn ? AnyShapeStyle(ThemeColor.onAccent) : AnyShapeStyle(ThemeColor.dim))
            .frame(width: Target.minimum, height: Target.minimum)
            .background(RoundedRectangle(cornerRadius: Radius.control, style: .continuous).fill(isOn ? ThemeColor.accent : ThemeColor.field))
            .overlay { RoundedRectangle(cornerRadius: Radius.control, style: .continuous).strokeBorder(ThemeColor.line, lineWidth: 1) }
            .accessibilityHidden(true)
    }
}

/// A calendar with a clock when off (checked every week), with a tick when on (checked only every few weeks).
struct RarelySymbol: View {
    var isOn: Bool
    var body: some View {
        Image(systemName: isOn ? "calendar.badge.checkmark" : "calendar.badge.clock").accessibilityHidden(true)
    }
}

/// The "Mark rarely" pass, pinned at the top: what to do, and Done (sends every change, with one Undo).
struct RarelyPassBar: View {
    var changed: Int
    var done: () -> Void
    var cancel: () -> Void

    var body: some View {
        HStack(spacing: Space.m) {
            Text(changed == 0 ? "Tap each item that rarely runs out." : "\(changed) to change. Tap more, then Done.")
                .textRole(.footnote).foregroundStyle(ThemeColor.dim)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Cancel", action: cancel).buttonStyle(.secondary(fills: false))
            Button("Done", action: done).buttonStyle(.primary(compact: true))
        }
    }
}
