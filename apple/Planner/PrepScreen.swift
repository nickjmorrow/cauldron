import SharedUI
import SwiftUI

/// The next prep day as a checklist: what comes out of the freezer, then what to make, so every typical meal has
/// what it needs. The prep day after it waits, folded, underneath. Ticks are shared with the web page and start over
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
                    Section {
                        DisclosureGroup(isExpanded: $showAfter) {
                            ForEach(after.tasks) { task in row(task, on: after) }
                        } label: {
                            VStack(alignment: .leading, spacing: Space.xxs) {
                                Text("Then \(after.label)").textRole(.headline).foregroundStyle(ThemeColor.text)
                                Text("For \(after.covers) · \(status(after))").textRole(.caption).foregroundStyle(ThemeColor.dim)
                            }
                            .frame(minHeight: Target.minimum, alignment: .leading)
                        }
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
        .overlay {
            if let week = planner.week, week.days.allSatisfy(\.tasks.isEmpty) {
                EmptyState("No prep coming up", systemImage: "frying.pan", message: "None of the meals with prep are in the base day.")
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
            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                Text(day.label).textRole(.title).foregroundStyle(ThemeColor.text)
                if !day.when.isEmpty { Chip(day.when, tone: .accent) }
            }
            Text("For \(day.covers) · \(status(day))").textRole(.secondary).foregroundStyle(ThemeColor.dim)
        }
        .padding(.top, Space.s)
    }

    /// Out of the freezer first (quick), then what to make.
    @ViewBuilder
    private func groups(_ day: PrepDay) -> some View {
        if !day.thaw.isEmpty {
            Section {
                ForEach(day.thaw) { task in row(task, on: day) }
            } header: {
                SectionLabel("Out of the freezer")
            }
            .listRowBackground(ThemeColor.card.view)
        }
        if !day.make.isEmpty {
            Section {
                ForEach(day.make) { task in row(task, on: day) }
            } header: {
                SectionLabel("Make")
            }
            .listRowBackground(ThemeColor.card.view)
        }
    }

    private func row(_ task: PrepTask, on day: PrepDay) -> some View {
        Button {
            Task { await planner.tick(task, on: day, !task.done) }
        } label: {
            HStack(alignment: .top, spacing: Space.m) {
                CheckMark(done: task.done)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                        Text(task.name).textRole(.headline).foregroundStyle(ThemeColor.text)
                        if task.isThaw, !task.note.isEmpty {
                            Text(task.note).textRole(.caption).foregroundStyle(ThemeColor.dim)
                        }
                    }
                    if !task.isThaw {
                        Text(task.note.isEmpty ? task.text : "\(task.text) · \(task.note)")
                            .textRole(.secondary).foregroundStyle(ThemeColor.dim)
                    }
                }
                .strikethrough(task.done, color: Theme.muted)
                .opacity(task.done ? 0.6 : 1)
                Spacer(minLength: 0)
            }
            .frame(minHeight: Target.minimum)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(task.isThaw ? "Take \(task.name) out of the freezer, \(task.note)" : "\(task.name): \(task.text), \(task.note)")
        .accessibilityAddTraits(task.done ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint(task.done ? "Takes the tick back" : "Ticks it off")
    }
}
