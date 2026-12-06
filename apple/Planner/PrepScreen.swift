import SharedUI
import SwiftUI

/// The next prep day as a checklist, grouped by kind (meats, vegetables, starches, sauces): each task says what to do
/// with amounts and which meals it's for, so every usual meal has what it needs. The prep day after it waits, folded, underneath. Ticks are shared with the web page and start over
/// each week.
struct PrepScreen: View {
    var planner: Planner
    @Environment(\.scenePhase) private var scenePhase
    @State private var showAfter = false

    var body: some View {
        List {
            if let week = planner.week, let next = week.days.first {
                Section {
                    title(next)
                        .listRowBackground(Color.clear)
                }
                groups(next)
                if week.days.count > 1 {
                    let after = week.days[1]
                    // The day after, folded, with how much is left in words.
                    DisclosureSection("Then \(after.label) · For \(after.covers) · \(status(after))", isExpanded: $showAfter) {
                        ForEach(after.tasks) { task in row(task, on: after) }
                    }
                    .listRowBackground(ThemeColor.card.view)
                }
            }
            if let error = planner.error {
                Text(error).textRole(.footnote).foregroundStyle(ThemeColor.warning).listRowBackground(Color.clear)
            }
        }
        #if os(iOS)
        .listStyle(.insetGrouped)
        #endif
        .listSurface()
        .rowsInList()
        .overlay {
            if let week = planner.week, week.days.allSatisfy(\.tasks.isEmpty) {
                EmptyState("No prep coming up", systemImage: "frying.pan", message: "Nothing made ahead is in a meal you eat in a usual week.")
            } else if planner.week == nil, planner.loading {
                ProgressView()
            }
        }
        .refreshable { await planner.loadWeek() }
        .task { await planner.loadWeek() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await planner.loadWeek() } } }
    }

    private func status(_ day: PrepDay) -> String {
        day.left == 0 ? "all done" : "\(day.left) to do"
    }

    /// The next prep day's name, when it is, and how much is left.
    private func title(_ day: PrepDay) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            HStack(spacing: Space.s) {
                Text(day.label).textRole(.title).foregroundStyle(ThemeColor.text)
                if !day.when.isEmpty { Chip(day.when, tone: .warning) }
            }
            Text("For \(day.covers) · \(status(day))").textRole(.secondary).monospacedDigit().foregroundStyle(ThemeColor.dim)
        }
        .padding(.top, Space.s)
    }

    /// One section per kind; in each, what comes out of the freezer before what's made.
    private func groups(_ day: PrepDay) -> some View {
        ForEach(day.shownGroups) { group in
            Section {
                ForEach(group.tasks) { task in row(task, on: day) }
            } header: {
                SectionLabel(group.title)
            }
            .listRowBackground(ThemeColor.card.view)
        }
    }

    private func row(_ task: PrepTask, on day: PrepDay) -> some View {
        Button {
            Task { await planner.tick(task, on: day, !task.done) }
        } label: {
            ListRowFrame {
                CheckBoxMark(isOn: task.done)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    HStack(spacing: Space.s) {
                        Text(task.name)
                            .textRole(.callout)
                            .foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.text)
                            .strikethrough(task.done, color: Theme.faint)
                        if task.isThaw { Chip("From the freezer", tone: .info) }
                        if let portions = task.portions { Text(portions).textRole(.footnote).monospacedDigit().foregroundStyle(ThemeColor.dim) }
                    }
                    // What to do, with amounts; then anything to know, what doesn't add up, and which meals it's for.
                    Text(task.text).textRole(.footnote).foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.text)
                    if !task.note.isEmpty { Text(task.note).textRole(.footnote).foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.text) }
                    if let warning = task.warning, !warning.isEmpty { Text(warning).textRole(.footnote).foregroundStyle(ThemeColor.warning) }
                    if let forText = task.forText { Text(forText).textRole(.footnote).foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.dim) }
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, Space.s)
                Spacer(minLength: 0)
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel([task.name, task.text, task.note, task.forText ?? ""].filter { !$0.isEmpty }.joined(separator: ". "))
        .accessibilityAddTraits(task.done ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint(task.done ? "Takes the tick back" : "Ticks it off")
    }
}
