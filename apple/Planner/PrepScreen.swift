import SharedUI
import SwiftUI

/// Everything that's prepped, as one list under a filter. It opens on the next prep day, picked for you and shown as
/// the chip that's on; the other prep day is one tap away, and Clear shows it all: every prep day's tasks, then what's
/// made ahead but not due. A picked filter lasts until the tab is left (`visit` changes) or the day changes.
/// Tasks are a checklist grouped by kind (meats, vegetables, starches, sauces). Each row is short: the box (it only
/// ticks), the name, what to do and how much, and the meals it's for. The rest of the row opens the step in full above
/// the recipe that says how it's made; with no recipe the step's own words show on the row. Ticks are shared with the
/// web page and start over each week.
struct PrepScreen: View {
    var planner: Planner
    /// Goes up each time the tab is left, which puts the suggested filter back.
    var visit = 0
    @Environment(\.scenePhase) private var scenePhase
    @State private var choice: PrepWeek.Choice?
    @State private var opened: Opened?
    @State private var guidePage: PrepGuideScreen.Page?

    init(planner: Planner, visit: Int = 0, guidePage: PrepGuideScreen.Page? = nil) {
        self.planner = planner
        self.visit = visit
        _guidePage = State(initialValue: guidePage)
    }

    /// A row opened: its task and the prep day it's on.
    struct Opened: Hashable {
        var task: PrepTask
        var dayLabel: String
    }

    var body: some View {
        List {
            if let week = planner.week, !week.days.isEmpty {
                let filter = week.activeFilter(choice)
                Section {
                    FilterBar(count: filter == nil ? "All prep" : nil, clear: filter == nil ? nil : { choice = .init(filter: nil, on: week.today) }) {
                        ForEach(week.days) { day in
                            FilterChip(day.title, isOn: filter == day.date) { choice = .init(filter: filter == day.date ? nil : day.date, on: week.today) }
                        }
                    }
                    .filterBarGutter(0)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    // One prep day alone: its name sits right under its chip.
                    if let only = week.days.first(where: { $0.date == filter }) {
                        title(only)
                            .listRowBackground(Color.clear)
                    }
                }
                ForEach(week.parts(filter)) { part in
                    if let day = part.day {
                        if filter == nil {
                            Section {
                                title(day)
                                    .listRowBackground(Color.clear)
                            }
                        }
                        groups(day)
                    } else {
                        Section {
                            ForEach(part.tasks) { task in row(task, on: nil) }
                        } header: {
                            SectionLabel(part.title)
                        }
                        .listRowBackground(ThemeColor.card.view)
                    }
                }
            }
            // The guide: every meal of the day and how it's prepped, and the kitchen tools.
            Section {
                guideLink("Every meal in your day", systemImage: "list.bullet.rectangle", page: .meals)
                guideLink("Kitchen tools", systemImage: "fork.knife", page: .tools)
            } header: {
                SectionLabel("Guide")
            }
            .listRowBackground(ThemeColor.card.view)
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
        .navigationDestination(item: $opened) { PrepStepScreen(planner: planner, task: $0.task, dayLabel: $0.dayLabel) }
        .navigationDestination(item: $guidePage) { PrepGuideScreen(planner: planner, page: $0) }
        .refreshable { await planner.loadWeek() }
        .task { await planner.loadWeek() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await planner.loadWeek() } } }
        .onChange(of: visit) { choice = nil }
    }

    private func guideLink(_ title: String, systemImage: String, page: PrepGuideScreen.Page) -> some View {
        Button {
            guidePage = page
        } label: {
            HStack(spacing: Space.s) {
                Label(title, systemImage: systemImage).textRole(.callout).foregroundStyle(ThemeColor.text)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").textRole(.footnote).foregroundStyle(ThemeColor.faint).accessibilityHidden(true)
            }
            .frame(minHeight: Target.minimum)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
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

    /// A task's row; `day` nil for something made ahead that isn't scheduled, which has no box to tick.
    private func row(_ task: PrepTask, on day: PrepDay?) -> some View {
        ListRowFrame {
            if let day {
                Button {
                    Task { await planner.tick(task, on: day, !task.done) }
                } label: {
                    CheckBoxMark(isOn: task.done).frame(width: Target.minimum, height: Target.minimum).contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                .accessibilityLabel("\(task.name): \(task.short ?? task.text)")
                .accessibilityAddTraits(task.done ? .isSelected : [])
                .accessibilityHint(task.done ? "Takes the tick back" : "Ticks it off")
            }
            Button {
                opened = Opened(task: task, dayLabel: day?.label ?? "")
            } label: {
                HStack(spacing: Space.s) {
                    VStack(alignment: .leading, spacing: Space.xxs) {
                        HStack(spacing: Space.s) {
                            Text(task.name)
                                .textRole(.callout)
                                .foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.text)
                                .strikethrough(task.done, color: Theme.faint)
                            if task.isThaw { Chip("From the freezer", tone: .info) }
                        }
                        if let short = task.short {
                            Text(short).textRole(.footnote).monospacedDigit().foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.dim)
                        }
                        if let usedIn = task.usedIn, !usedIn.isEmpty {
                            Text("For \(usedIn)").textRole(.footnote).lineLimit(1).foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.dim)
                        }
                        // No recipe (or an older server): the step's own words are the how-to.
                        if task.recipeId == nil {
                            Text(task.text).textRole(.footnote).foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.text)
                        }
                        if let warning = task.warning, !warning.isEmpty { Text(warning).textRole(.footnote).foregroundStyle(ThemeColor.warning) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, Space.s)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").textRole(.footnote).foregroundStyle(ThemeColor.faint).accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(task.recipeName.map { "Opens the \($0) recipe" } ?? "Opens the step in full")
        }
    }
}
