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
                            Text("Then \(after.label) · For \(after.covers) · \(status(after))")
                                .textRole(.secondary).monospacedDigit().foregroundStyle(ThemeColor.dim)
                                .frame(minHeight: Target.minimum, alignment: .leading)
                        }
                        .tint(ThemeColor.faint)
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
            HStack(spacing: Space.s) {
                Text(day.label).textRole(.title).foregroundStyle(ThemeColor.text)
                if !day.when.isEmpty { Chip(day.when, tone: .warning) }
            }
            Text("For \(day.covers) · \(status(day))").textRole(.secondary).monospacedDigit().foregroundStyle(ThemeColor.dim)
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
            HStack(spacing: Space.m) {
                CheckMark(done: task.done)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    // A thaw is one line ("Tomato sauce · 1 serving"); a batch to make has what to do under its name.
                    Text(task.isThaw && !task.note.isEmpty ? "\(task.name) · \(task.note)" : task.name)
                        .textRole(.callout)
                        .foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.text)
                        .strikethrough(task.done, color: Theme.faint)
                    if !task.isThaw {
                        Text(task.note.isEmpty ? task.text : "\(task.text) · \(task.note)")
                            .textRole(.footnote).foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.dim)
                    }
                }
                .padding(.vertical, Space.s)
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
