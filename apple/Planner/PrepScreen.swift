import SharedUI
import SwiftUI

/// This week's prep as a checklist: what to make or take out of the freezer on each prep day, so every typical meal
/// has what it needs. Ticks are shared with the web page and start over each Sunday.
struct PrepScreen: View {
    var planner: Planner
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        List {
            if let week = planner.week {
                Section {
                    Text("Sunday covers Sunday to Tuesday, Wednesday the rest of the week. The list starts fresh each Sunday.")
                        .textRole(.footnote).foregroundStyle(ThemeColor.dim)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 0, leading: Space.xs, bottom: 0, trailing: Space.xs))
                }
                ForEach(week.days) { day in
                    Section {
                        ForEach(day.tasks) { task in row(task) }
                    } header: {
                        header(day, today: day.date == week.today)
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
                EmptyState("No prep this week", systemImage: "frying.pan", message: "None of the meals with prep are in the base day.")
            } else if planner.week == nil, planner.loading {
                ProgressView()
            }
        }
        .refreshable { await planner.loadWeek() }
        .task { await planner.loadWeek() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await planner.loadWeek() } } }
    }

    private func header(_ day: PrepDay, today: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.s) {
            SectionLabel("\(day.label) · for \(day.covers)")
            if today { Chip("Today", tone: .accent) }
            Spacer()
            Text(day.left == 0 ? "All done" : "\(day.left) to do").textRole(.caption).foregroundStyle(ThemeColor.dim).textCase(nil)
        }
    }

    private func row(_ task: PrepTask) -> some View {
        Button {
            Task { await planner.tick(task, !task.done) }
        } label: {
            HStack(alignment: .top, spacing: Space.m) {
                CheckMark(done: task.done)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    HStack(spacing: Space.xs) {
                        if task.isThaw {
                            Image(systemName: "snowflake").foregroundStyle(ThemeColor.info).accessibilityHidden(true)
                            Text("Thaw").foregroundStyle(ThemeColor.dim)
                        }
                        Text(task.name).foregroundStyle(ThemeColor.text)
                    }
                    .textRole(.body, weight: .semibold)
                    Text(task.text).textRole(.callout).foregroundStyle(ThemeColor.text)
                    if !task.note.isEmpty {
                        Text(task.note).textRole(.footnote).foregroundStyle(ThemeColor.dim)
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
        .accessibilityAddTraits(task.done ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint(task.done ? "Takes the tick back" : "Ticks it off")
    }
}
