import SharedUI
import SwiftUI

/// The meals to prep for, as chips (all on until turned off, remembered on this device), over one list for one prep
/// day: the next one, with a small switch to the other. A picked day lasts until the tab is left (`visit` changes) or
/// the day changes. The server leaves the meals turned off out of the week and scales what they share.
/// Tasks are a checklist grouped by kind (meats, vegetables, starches, sauces). Each row is short: the box (it only
/// ticks), the name, what to do and how much, and the meals it's for. The rest of the row opens the step in full above
/// the recipe that says how it's made; with no recipe the step's own words show on the row. What's made ahead but not
/// due folds under the list. Ticks are shared with the web page and start over each week.
struct PrepScreen: View {
    var planner: Planner
    /// Goes up each time the tab is left, which puts the next prep day back.
    var visit = 0
    @Environment(\.scenePhase) private var scenePhase
    @State private var choice: PrepWeek.Choice?
    @State private var opened: Opened?
    @State private var guidePage: PrepGuideScreen.Page?
    @State private var showsUnscheduled = false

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
            if let week = planner.week, let day = week.activeDay(choice) {
                Section {
                    if let meals = week.slots, !meals.isEmpty { mealChips(meals) }
                    HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                        title(day)
                        Spacer(minLength: 0)
                        if week.days.count > 1 { daySwitch(week, shown: day) }
                    }
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    if day.tasks.isEmpty {
                        Text(nothing(week)).textRole(.secondary).foregroundStyle(ThemeColor.dim).listRowBackground(Color.clear)
                    }
                }
                groups(day)
                if let rest = week.unscheduled, !rest.isEmpty {
                    DisclosureSection("Not scheduled", count: rest.count, isExpanded: $showsUnscheduled) {
                        ForEach(rest) { task in row(task, on: nil).listRowBackground(ThemeColor.card.view) }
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
            if planner.week == nil, planner.loading {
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

    private func mealChips(_ meals: [String]) -> some View {
        FilterBar {
            ForEach(meals, id: \.self) { meal in
                FilterChip(meal, isOn: !planner.skippedMeals.contains(meal), look: .soft) { Task { await planner.toggle(meal: meal) } }
            }
        }
        .filterBarStyle(.wrapping)
        .filterBarGutter(0)
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }

    private func daySwitch(_ week: PrepWeek, shown: PrepDay) -> some View {
        SegmentedPill(
            "Prep day",
            selection: Binding(get: { shown.date }, set: { choice = .init(date: $0, on: week.today) }),
            options: week.days.map(\.date)
        ) { date in
            String(week.days.first { $0.date == date }?.label.prefix(3) ?? "")
        }
        .fixedSize()
    }

    private func nothing(_ week: PrepWeek) -> String {
        if let meals = week.slots, !meals.isEmpty, meals.allSatisfy(planner.skippedMeals.contains) { return "No meals picked: turn one on above." }
        if !planner.skippedMeals.isEmpty { return "Nothing to prep for these meals." }
        return "No prep coming up: nothing made ahead is in a meal you eat in a usual week."
    }

    /// The prep day's name, when it is, and how much is left.
    private func title(_ day: PrepDay) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            HStack(spacing: Space.s) {
                Text(day.label).textRole(.title).foregroundStyle(ThemeColor.text)
                if !day.when.isEmpty { Chip(day.when, tone: .warning) }
            }
            if !day.tasks.isEmpty {
                Text("For \(day.covers) · \(day.left == 0 ? "all done" : "\(day.left) to do")").textRole(.secondary).monospacedDigit().foregroundStyle(ThemeColor.dim)
            }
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
                        if let all = task.allShort {
                            Text("All meals: \(all)").textRole(.footnote).monospacedDigit().foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.dim)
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
