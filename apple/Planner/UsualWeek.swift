import SharedUI
import SwiftUI

/// One open row of the weekly check: its name and a week's amount and meals (a staple: what to buy), then its two
/// choices: "Have it" (at home this week; it moves into "Checked this week") and the "Rarely runs out" switch (touch
/// and hold or right-click does it too). Nothing is put on the list from a row: whatever is left unmarked goes on in
/// one go from the bar on top.
struct UsualRow: View {
    var item: UsualItem
    var onHave: () -> Void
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
            Button("Have it", action: onHave)
                .buttonStyle(.secondary(fills: false))
                .fixedSize()
                .accessibilityLabel("Have \(item.name): it's at home")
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

/// The top of the weekly check, pinned: what the pass is, how many are left, and the one finishing action, which puts
/// everything still unmarked on the list; once none are left, what the week came to and the way to the list, with
/// Undo for the finishing action. "Reset", a quiet menu on its own line, has choices that each say how many they
/// change, ask once and have Undo; one with nothing to change is disabled. None touches To buy.
struct CheckBar: View {
    var usual: UsualWeek
    var planner: Planner
    var afterward: () async -> Void
    var seeList: () -> Void
    @State private var asking: ResetChoice?

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            bar
            if planner.lastBulk == nil || usual.left == 0 { resetMenu }
        }
        .confirmationDialog(asking?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible, presenting: asking) { choice in
            Button(choice.title.replacingOccurrences(of: "?", with: ""), role: choice == .unmarkRarely ? .destructive : nil) {
                Task { await planner.reset(choice); await afterward() }
            }
            Button("Cancel", role: .cancel) {}
        } message: { choice in
            Text(choice.message(usual))
        }
    }

    private var resetMenu: some View {
        Menu {
            ForEach([ResetChoice.have, .rarelyNow, .startOver], id: \.self) { choice in
                Button("\(choice.label) (\(choice.count(usual)))") { asking = choice }.disabled(choice.count(usual) == 0)
            }
            Divider()
            Button("\(ResetChoice.unmarkRarely.label) (\(ResetChoice.unmarkRarely.count(usual)))", role: .destructive) { asking = .unmarkRarely }
                .disabled(ResetChoice.unmarkRarely.count(usual) == 0)
        } label: {
            Text("Reset").textRole(.footnote).foregroundStyle(ThemeColor.dim).underline()
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .fixedSize()
        .accessibilityHint("Open this week's marks again, bring rarely items into the check, or unmark them")
    }

    @ViewBuilder private var bar: some View {
        if usual.left == 0 {
            HStack(spacing: Space.m) {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    Text("Week of \(weekOf) done").textRole(.callout).foregroundStyle(ThemeColor.text)
                    Text(finishedDetail).textRole(.footnote).foregroundStyle(ThemeColor.dim)
                }
                Spacer(minLength: Space.s)
                if planner.lastBulk != nil {
                    Button("Undo") { planner.undoBulk(); Task { try? await Task.sleep(for: .seconds(1)); await afterward() } }
                        .buttonStyle(.secondary(fills: false))
                }
                Button("See To buy", action: seeList).buttonStyle(.primary(compact: true))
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

    /// "Added 5 to To buy, 9 at home."
    private var finishedDetail: String {
        if case let .need(ids, _) = planner.lastBulk { return "Added \(ids.count) to To buy, \(usual.atHomeCount) at home." }
        return "\(usual.onListCount) on To buy, \(usual.atHomeCount) at home."
    }

    private var count: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text("Mark what's at home. The rest goes on To buy.").textRole(.footnote).foregroundStyle(ThemeColor.text).lineLimit(2)
            Text(progress).textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(1)
        }
    }

    /// "13 left · 2 at home · 1 already on To buy".
    private var progress: String {
        var parts = ["\(usual.left) left", "\(usual.atHomeCount) at home"]
        if usual.onListCount > 0 { parts.append("\(usual.onListCount) already on To buy") }
        return parts.joined(separator: " · ")
    }

    private var buttons: some View {
        Button("Add the other \(usual.left) to To buy") { Task { await planner.addAllUnticked(); await afterward() } }
            .buttonStyle(.primary(compact: true))
            .fixedSize()
            .accessibilityHint("Everything not marked as at home goes on To buy, for its meals")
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
                // The symbol with a short word, so it says what it does, with a full-size target.
                Button(action: toggle) {
                    Label { Text("Rarely") } icon: { RarelySymbol(isOn: isOn) }
                        .labelStyle(.titleAndIcon)
                        .textRole(.footnote)
                        .lineLimit(1)
                        .foregroundStyle(isOn ? AnyShapeStyle(ThemeColor.accent.onField) : AnyShapeStyle(ThemeColor.dim))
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

/// A choice of the weekly check's Reset menu (POST /api/shopping/usual {action: "reset", what}).
enum ResetChoice: String, Identifiable {
    case have, rarelyNow, startOver, unmarkRarely
    var id: String { rawValue }

    var label: String {
        switch self {
        case .have: "Reset \u{201C}Have it\u{201D}"
        case .rarelyNow: "Check Rarely Items Now"
        case .startOver: "Start the Week Over"
        case .unmarkRarely: "Unmark All Rarely"
        }
    }

    /// How many it would change in this week as shown.
    func count(_ usual: UsualWeek) -> Int {
        let items = usual.groups.flatMap(\.items)
        let have = items.filter(\.have).count
        let waiting = usual.rarely?.count ?? 0
        switch self {
        case .have: return have
        case .rarelyNow: return waiting
        case .startOver: return have + waiting
        case .unmarkRarely: return (items + (usual.rarely ?? [])).filter { ($0.checkEvery ?? 1) > 1 }.count
        }
    }

    var title: String {
        switch self {
        case .have: "Open the at-home items again?"
        case .rarelyNow: "Check rarely items now?"
        case .startOver: "Start this week's check over?"
        case .unmarkRarely: "Unmark all rarely?"
        }
    }

    func message(_ usual: UsualWeek) -> String {
        let n = count(usual)
        switch self {
        case .have: return "The \(n) marked at home this week open again. To buy stays as it is."
        case .rarelyNow: return "The \(n) waiting rarely items come into this week's check. They stay marked Rarely."
        case .startOver:
            return "The \(ResetChoice.have.count(usual)) marked at home open again and the \(ResetChoice.rarelyNow.count(usual)) waiting rarely items come in. To buy stays as it is."
        case .unmarkRarely: return "\u{201C}Rarely runs out\u{201D} comes off all \(n); each is checked every week again."
        }
    }

    /// What happened, for the Undo toast: "Reset: 3 open again".
    var done: String {
        switch self {
        case .have, .startOver: "open again"
        case .rarelyNow: "brought into this week"
        case .unmarkRarely: "unmarked as rarely"
        }
    }

    var undoName: String {
        switch self {
        case .have: "Reset Have It"
        case .rarelyNow: "Check Rarely Items Now"
        case .startOver: "Start the Week Over"
        case .unmarkRarely: "Unmark All Rarely"
        }
    }
}
