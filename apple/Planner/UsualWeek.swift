import SharedUI
import SwiftUI

/// One open row of the weekly check: its name and a week's amount and meals (a staple: what to buy), then the two
/// answers, Have (at home) and Need (on the list for its meals), then the quiet "Rarely runs out" switch (touch and
/// hold or right-click does it too). Answering moves it into "Checked this week".
struct UsualRow: View {
    var item: UsualItem
    var onHave: () -> Void
    var onNeed: () -> Void
    var onRarely: (Bool) -> Void

    private var detail: String {
        var parts = item.stapleId == nil ? ["\(item.amount) a week", item.forMeals] : [item.amount.isEmpty ? "Staple" : item.amount]
        if item.rarelyRunsOut { parts.append(item.nextCheckText.map { "next check \($0)" } ?? "rarely runs out") }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        ListRowFrame {
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text(item.name).textRole(.callout).foregroundStyle(ThemeColor.text).lineLimit(2)
                Text(detail).textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(1)
            }
            .padding(.vertical, Space.s)
            Spacer(minLength: Space.s)
            Button("Have", action: onHave)
                .buttonStyle(.secondary(fills: false))
                .accessibilityLabel("Have \(item.name): it's at home")
            Button("Need", action: onNeed)
                .buttonStyle(.secondary(fills: false))
                .accessibilityLabel("Need \(item.name): put it on the list")
            RarelyToggle(name: item.name, isOn: item.rarelyRunsOut, compact: true) { onRarely(!item.rarelyRunsOut) }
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

/// An answered row, one line: at home (with the way to take that back) or on the list.
struct CheckedRow: View {
    var item: UsualItem
    var onNotHome: () -> Void

    var body: some View {
        ListRowFrame {
            Image(systemName: "checkmark").foregroundStyle(ThemeColor.accent).accessibilityHidden(true)
            Text(item.name).textRole(.callout).foregroundStyle(ThemeColor.dim).lineLimit(1)
            Spacer(minLength: Space.s)
            Text(item.onList ? "on the list" : "at home").textRole(.footnote).foregroundStyle(ThemeColor.faint)
            if item.have, !item.onList {
                Button("Not at home", action: onNotHome)
                    .buttonStyle(.secondary(fills: false))
                    .accessibilityLabel("\(item.name) isn't at home after all")
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The top of the weekly check, pinned: how many are left, and the two ways to answer every open row at once, or,
/// once none are left, the week's answer and the way to the list. Undo after a bulk answer takes its place.
struct CheckBar: View {
    var usual: UsualWeek
    var planner: Planner
    var afterward: () async -> Void
    var seeList: () -> Void

    var body: some View {
        if usual.left == 0 {
            HStack(spacing: Space.m) {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    Text("Week of \(weekOf) checked").textRole(.callout).foregroundStyle(ThemeColor.text)
                    Text(finishedDetail).textRole(.footnote).foregroundStyle(ThemeColor.dim)
                }
                Spacer(minLength: Space.s)
                if planner.lastBulk != nil {
                    Button("Undo") { planner.undoBulk(); Task { try? await Task.sleep(for: .seconds(1)); await afterward() } }
                        .buttonStyle(.secondary(fills: false))
                }
                Button("See the list", action: seeList).buttonStyle(.primary(compact: true))
            }
        } else if let last = planner.lastBulk {
            UndoToast("\(last.message) · Undo", systemImage: "arrow.uturn.backward") {
                planner.undoBulk(); Task { try? await Task.sleep(for: .seconds(1)); await afterward() }
            } onDismiss: { planner.dismissBulk() }
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Space.s) { count; Spacer(minLength: Space.s); buttons }
                VStack(alignment: .leading, spacing: Space.s) { count; HStack(spacing: Space.s) { buttons } }
            }
        }
    }

    /// "5 on your list, 9 at home", and what the last answer-for-all did while it can be taken back.
    private var finishedDetail: String {
        let line = "\(usual.onListCount) on your list, \(usual.atHomeCount) at home"
        return planner.lastBulk.map { "\(line) · \($0.message)" } ?? line
    }

    private var count: some View {
        Text("\(usual.left) left to check · \(usual.checked.count) of \(usual.items.count) done")
            .textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(1)
    }

    @ViewBuilder private var buttons: some View {
        Button("Need the other \(usual.left)") { Task { await planner.addAllUnticked(); await afterward() } }
            .buttonStyle(.secondary)
            .fixedSize()
        Button("Have the other \(usual.left)") { Task { await planner.haveAllUnticked(); await afterward() } }
            .buttonStyle(.secondary)
            .fixedSize()
    }

    /// "Dec 6", the week's Sunday.
    private var weekOf: String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.date(from: usual.week)?.formatted(.dateTime.month(.abbreviated).day()) ?? usual.week
    }
}

/// The "Rarely runs out" switch at a row's trailing edge, one tap. On the Mac it says so in words beside the symbol
/// ("Rarely runs out", "Rarely runs out ✓" when on); on iPhone, where rows are narrow, it's the symbol on a square,
/// filled with a tick when on, with the words for VoiceOver. `compact`: drawn quieter (the weekly check's rows; a Mac To buy row).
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
            if compact {
                // Quiet: the symbol alone, dim until on, with a full-size target.
                Button(action: toggle) {
                    RarelySymbol(isOn: isOn)
                        .foregroundStyle(isOn ? AnyShapeStyle(ThemeColor.accent.onField) : AnyShapeStyle(ThemeColor.faint))
                        .frame(minWidth: Target.minimum, minHeight: Target.minimum)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
            } else {
                Button(action: toggle) { RarelySymbol(isOn: isOn) }
                    .buttonStyle(.icon(prominent: isOn))
            }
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

/// "Your staples", with how many suggestions wait in it.
func staplesLabel(_ usual: UsualWeek) -> String {
    let waiting = usual.suggested?.count ?? 0
    return waiting > 0 ? "Your staples · \(waiting) suggested" : "Your staples"
}
