import SharedUI
import SwiftUI

/// The meals to prep for, as chips (all on until turned off, remembered on this device), over one list: each thing made
/// ahead once, with how much to have prepped at a time. The server leaves the meals turned off out and shrinks what
/// they share. Rows are a checklist grouped by kind (meats, vegetables, starches, sauces). Each row is short: the box
/// (it only ticks), the name, how much, and the meals it's for. The rest of the row opens the step in full above the
/// recipe that says how it's made; with no recipe the step's own words show on the row. What no usual week eats folds
/// under the list. Ticks are shared with the web page and clear when the next half-week starts.
struct PrepScreen: View {
    var planner: Planner
    @Environment(\.scenePhase) private var scenePhase
    @State private var opened: PrepTask?
    @State private var guidePage: PrepGuideScreen.Page?
    @State private var showsOther = false

    init(planner: Planner, guidePage: PrepGuideScreen.Page? = nil) {
        self.planner = planner
        _guidePage = State(initialValue: guidePage)
    }

    var body: some View {
        List {
            if let week = planner.week, let list = week.standing {
                Section {
                    if let meals = week.slots, !meals.isEmpty { mealChips(meals) }
                    summary(list)
                    if list.rows.isEmpty {
                        Text(nothing(week)).textRole(.secondary).foregroundStyle(ThemeColor.dim).listRowBackground(Color.clear)
                    }
                }
                ForEach(list.groups) { group in
                    Section {
                        ForEach(group.tasks) { task in row(task) }
                    } header: {
                        SectionLabel(group.title)
                    }
                    .listRowBackground(ThemeColor.card.view)
                }
                if !list.other.isEmpty {
                    DisclosureSection("Not in a usual week", count: list.other.count, isExpanded: $showsOther) {
                        ForEach(list.other) { task in row(task).listRowBackground(ThemeColor.card.view) }
                    }
                }
            } else if planner.week != nil {
                Text("The server is older than this app: update it to see the list.")
                    .textRole(.secondary).foregroundStyle(ThemeColor.dim).listRowBackground(Color.clear)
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
        .navigationDestination(item: $opened) { PrepStepScreen(planner: planner, task: $0) }
        .navigationDestination(item: $guidePage) { PrepGuideScreen(planner: planner, page: $0) }
        .refreshable { await planner.loadWeek() }
        .task { await planner.loadWeek() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await planner.loadWeek() } } }
    }

    /// What the amounts are for, and how much is left.
    private func summary(_ list: PrepStanding) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text("Enough for half a week. Prep twice a week.").textRole(.secondary).foregroundStyle(ThemeColor.text)
            if !list.rows.isEmpty {
                Text(list.left == 0 ? "All done for this half week" : "\(list.left) to do").textRole(.secondary).monospacedDigit().foregroundStyle(ThemeColor.dim)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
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

    private func nothing(_ week: PrepWeek) -> String {
        if let meals = week.slots, !meals.isEmpty, meals.allSatisfy(planner.skippedMeals.contains) { return "No meals picked: turn one on above." }
        if !planner.skippedMeals.isEmpty { return "Nothing to prep for these meals." }
        return "Nothing to prep: nothing made ahead is in a meal you eat in a usual week."
    }

    /// A task's row; one with nothing to record (not due, or in no usual week) has no box to tick.
    private func row(_ task: PrepTask) -> some View {
        ListRowFrame {
            if task.canTick {
                Button {
                    Task { await planner.tick(task, !task.done) }
                } label: {
                    CheckBoxMark(isOn: task.done).frame(width: Target.minimum, height: Target.minimum).contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                .accessibilityLabel("\(task.name): \(task.short ?? task.text)")
                .accessibilityAddTraits(task.done ? .isSelected : [])
                .accessibilityHint(task.done ? "Takes the tick back" : "Ticks it off")
            }
            Button {
                opened = task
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
                        ForEach([task.batchLine, task.tickLine].compactMap { $0 }, id: \.self) { line in
                            Text(line).textRole(.footnote).monospacedDigit().foregroundStyle(task.done ? ThemeColor.faint : ThemeColor.dim)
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
