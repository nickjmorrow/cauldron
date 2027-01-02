import SharedUI
import SwiftUI

/// The meals to prep for, as chips (all on until turned off, remembered on this device), over one list: each thing made
/// ahead once, with how much to have prepped at a time, then what's kept on hand and the meals cooked on the day. The
/// server leaves the meals turned off out and shrinks what they share. A row opens the step in full above the recipe
/// that says how it's made; with no recipe the step's own words show on the row. What no usual week eats folds under
/// the list.
struct PrepScreen: View {
    var planner: Planner
    @Environment(\.scenePhase) private var scenePhase
    @State private var opened: PrepTask?
    @State private var cooked: OnTheDayMeal?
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
                    summary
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
                if let meals = list.onTheDay, !meals.isEmpty {
                    Section {
                        ForEach(meals) { meal in onTheDayRow(meal) }
                    } header: {
                        SectionLabel("Cooked on the day")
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
        .navigationDestination(item: $cooked) { RecipeScreen(planner: planner, id: $0.recipeId ?? $0.mealId, title: $0.name) }
        .navigationDestination(item: $guidePage) { PrepGuideScreen(planner: planner, page: $0) }
        #if os(macOS)
        // Every screen pushed from here is one deep, so back is closing whichever is open.
        .onReceive(NotificationCenter.default.publisher(for: .goBack)) { _ in
            opened = nil
            cooked = nil
            guidePage = nil
        }
        #endif
        .refreshable { await planner.loadWeek() }
        .task {
            await planner.loadWeek()
            openFromLaunch()
        }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await planner.loadWeek() } } }
    }

    /// Debug builds: `-open <name>` opens that row or meal, so a headless simulator can be screenshotted on it.
    private func openFromLaunch() {
        #if DEBUG
            guard let name = UserDefaults.standard.string(forKey: "open"), let list = planner.week?.standing else { return }
            opened = (list.rows + list.other).first { $0.name == name }
            if opened == nil { cooked = list.onTheDay?.first { $0.name == name } }
        #endif
    }

    private var summary: some View {
        Text("Enough for half a week. Prep twice a week.")
            .textRole(.secondary).foregroundStyle(ThemeColor.text)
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

    private func row(_ task: PrepTask) -> some View {
        openRow(hint: task.recipeName.map { "Opens the \($0) recipe" } ?? "Opens the step in full") {
            opened = task
        } content: {
            HStack(spacing: Space.s) {
                Text(task.name).textRole(.body).foregroundStyle(ThemeColor.text)
                if task.isThaw { Chip("From the freezer", tone: .info) }
            }
            if let short = task.short {
                Text(short).textRole(.callout).monospacedDigit().foregroundStyle(ThemeColor.text)
            }
            if let line = task.batchLine { Text(line).textRole(.footnote).monospacedDigit().foregroundStyle(ThemeColor.dim) }
            if let usedIn = task.usedIn, !usedIn.isEmpty {
                Text("For \(usedIn)").textRole(.footnote).lineLimit(1).foregroundStyle(ThemeColor.dim)
            }
            // No recipe (or an older server): the step's own words are the how-to.
            if task.recipeId == nil, !task.text.isEmpty {
                Text(task.text).textRole(.footnote).foregroundStyle(ThemeColor.text)
            }
            if let warning = task.warning, !warning.isEmpty { Text(warning).textRole(.footnote).foregroundStyle(ThemeColor.warning) }
        }
    }

    /// A meal with nothing made ahead. With a recipe the row opens it; without, its note is all there is.
    @ViewBuilder
    private func onTheDayRow(_ meal: OnTheDayMeal) -> some View {
        let words = Group {
            Text(meal.name).textRole(.body).foregroundStyle(ThemeColor.text)
            Text("\(meal.slot) · \(meal.time)").textRole(.footnote).monospacedDigit().foregroundStyle(ThemeColor.dim)
            if meal.recipeId == nil, !meal.note.isEmpty { Text(meal.note).textRole(.footnote).foregroundStyle(ThemeColor.text) }
        }
        if meal.recipeId == nil {
            ListRowFrame { stacked { words } }
        } else {
            openRow(hint: "Opens the recipe") { cooked = meal } content: { words }
        }
    }

    private func openRow(hint: String, open: @escaping () -> Void, @ViewBuilder content: () -> some View) -> some View {
        let words = stacked(content: content)
        return ListRowFrame {
            Button(action: open) {
                HStack(spacing: Space.s) {
                    words
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").textRole(.footnote).foregroundStyle(ThemeColor.faint).accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(hint)
        }
    }

    private func stacked(@ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) { content() }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, Space.s)
    }
}
