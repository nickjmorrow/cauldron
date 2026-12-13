import SharedUI
import SwiftUI

/// The next prep day as a checklist, grouped by kind (meats, vegetables, starches, sauces). Each row is short: the box
/// (it only ticks), the name and what to do and how much. The rest of the row opens the step in full above the recipe
/// that says how it's made; with no recipe the step's own words show on the row. The prep day after it waits, folded,
/// underneath. Ticks are shared with the web page and start over each week.
struct PrepScreen: View {
    var planner: Planner
    @Environment(\.scenePhase) private var scenePhase
    @State private var showAfter = false
    @State private var opened: Opened?
    @State private var guidePage: PrepGuideScreen.Page?

    init(planner: Planner, guidePage: PrepGuideScreen.Page? = nil) {
        self.planner = planner
        _guidePage = State(initialValue: guidePage)
    }

    /// A row opened: its task and the prep day it's on.
    struct Opened: Hashable {
        var task: PrepTask
        var dayLabel: String
    }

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

    private func row(_ task: PrepTask, on day: PrepDay) -> some View {
        ListRowFrame {
            Button {
                Task { await planner.tick(task, on: day, !task.done) }
            } label: {
                CheckBoxMark(isOn: task.done).frame(width: Target.minimum, height: Target.minimum).contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel("\(task.name): \(task.short ?? task.text)")
            .accessibilityAddTraits(task.done ? .isSelected : [])
            .accessibilityHint(task.done ? "Takes the tick back" : "Ticks it off")
            Button {
                opened = Opened(task: task, dayLabel: day.label)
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
