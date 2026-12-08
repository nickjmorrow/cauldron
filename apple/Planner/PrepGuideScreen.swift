import SharedUI
import SwiftUI

/// The prep guide, opened from the Prep screen: every meal of the day with what's made ahead for it and how much of it
/// goes into one serving, or how long it takes made on the day; then how each thing made ahead is made (prep day,
/// batch, keeping, steps, tools). `Kitchen tools` opens the tools list instead, the ones not owned marked.
struct PrepGuideScreen: View {
    enum Page: Hashable { case meals, tools }

    var planner: Planner
    var page: Page
    @State private var guide: PrepGuide?
    @State private var error: String?

    var body: some View {
        List {
            if let guide {
                switch page {
                case .meals: meals(guide)
                case .tools: tools(guide)
                }
            }
            if let error {
                Text(error).textRole(.footnote).foregroundStyle(ThemeColor.warning).listRowBackground(Color.clear)
            }
        }
        #if os(iOS)
        .listStyle(.insetGrouped)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .listSurface()
        .navigationTitle(page == .meals ? "Every meal" : "Kitchen tools")
        .overlay { if guide == nil, error == nil { ProgressView() } }
        .refreshable { await load() }
        .task { if guide == nil { await load() } }
    }

    private func load() async {
        do {
            guide = try await planner.guide()
            error = nil
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so the guide can't be shown.")
        }
    }

    @ViewBuilder
    private func meals(_ guide: PrepGuide) -> some View {
        if let missing = guide.missing, !missing.isEmpty {
            Section {
                Text("No prep or on-the-day time written yet for \(missing.joined(separator: ", ")).")
                    .textRole(.footnote).foregroundStyle(ThemeColor.warning)
            }
            .listRowBackground(ThemeColor.card.view)
        }
        ForEach(guide.slots) { slot in
            Section {
                ForEach(slot.meals) { meal in mealRow(meal) }
            } header: {
                SectionLabel(slot.name, count: slot.meals.count)
            }
            .listRowBackground(ThemeColor.card.view)
        }
        Section {
            ForEach(guide.components) { component in componentRow(component) }
        } header: {
            SectionLabel("How each thing is made", count: guide.components.count)
        }
        .listRowBackground(ThemeColor.card.view)
    }

    private func mealRow(_ meal: GuideMeal) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            HStack(spacing: Space.s) {
                Text(meal.name).textRole(.callout).foregroundStyle(ThemeColor.text)
                Spacer(minLength: 0)
                if let times = meal.timesPerWeek { Text("\(times.formatted(.number.precision(.fractionLength(0...1))))× a week").textRole(.footnote).monospacedDigit().foregroundStyle(ThemeColor.dim) }
            }
            ForEach(meal.ahead ?? []) { ahead in
                Text("Made ahead: \(ahead.name) (\(ahead.portion))" + ((ahead.serve ?? "").isEmpty ? "" : ". \(ahead.serve!)"))
                    .textRole(.footnote).foregroundStyle(ThemeColor.text)
            }
            if let fresh = meal.fresh {
                let lead = (meal.ahead ?? []).isEmpty ? "Nothing to prep: made fresh" : "On the day"
                Text("\(lead), \(fresh.minutes) min" + (fresh.note.isEmpty ? "" : ". \(fresh.note)")).textRole(.footnote).foregroundStyle(ThemeColor.text)
            }
            if meal.status == "missing" { Text("No prep written yet.").textRole(.footnote).foregroundStyle(ThemeColor.warning) }
            toolChips(meal.tools ?? [])
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, Space.xs)
    }

    private func componentRow(_ c: GuideComponent) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            HStack(spacing: Space.s) {
                Text(c.name).textRole(.callout).foregroundStyle(ThemeColor.text)
                if let kind = c.kindTitle { Chip(kind) }
            }
            if let when = c.when { Text(when).textRole(.footnote).foregroundStyle(ThemeColor.dim) }
            Text([c.batch, c.store].compactMap { $0 }.joined(separator: ". ")).textRole(.footnote).monospacedDigit().foregroundStyle(ThemeColor.text)
            ForEach(Array((c.steps ?? []).enumerated()), id: \.offset) { index, step in
                Text("\(index + 1). \(step)").textRole(.footnote).foregroundStyle(ThemeColor.text)
            }
            if let serve = c.serve, !serve.isEmpty { Text("On the day: \(serve)").textRole(.footnote).foregroundStyle(ThemeColor.text) }
            if let uses = c.meals, !uses.isEmpty {
                Text("Per serving: " + uses.map { "\($0.name) \($0.portion)" }.joined(separator: " · ")).textRole(.footnote).foregroundStyle(ThemeColor.dim)
            }
            toolChips(c.tools ?? [])
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, Space.xs)
    }

    @ViewBuilder
    private func tools(_ guide: PrepGuide) -> some View {
        let missing = guide.tools.filter { !$0.owned }
        let owned = guide.tools.filter(\.owned)
        if guide.tools.isEmpty {
            EmptyState("No tools listed", systemImage: "fork.knife", message: "Add them through the server's equipment list.").listRowBackground(Color.clear)
        }
        if !missing.isEmpty {
            Section {
                ForEach(missing) { toolRow($0) }
            } header: {
                SectionLabel("Not owned yet", count: missing.count)
            }
            .listRowBackground(ThemeColor.card.view)
        }
        if !owned.isEmpty {
            Section {
                ForEach(owned) { toolRow($0) }
            } header: {
                SectionLabel("Owned", count: owned.count)
            }
            .listRowBackground(ThemeColor.card.view)
        }
    }

    private func toolRow(_ tool: GuideTool) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text(tool.name).textRole(.callout).foregroundStyle(ThemeColor.text)
            if let product = tool.product, !product.isEmpty { Text(product).textRole(.footnote).foregroundStyle(ThemeColor.dim) }
            if let note = tool.note, !note.isEmpty { Text(note).textRole(.footnote).foregroundStyle(ThemeColor.text) }
            let used = tool.usedBy ?? []
            Text(used.isEmpty ? "Nothing in your day uses it" : "For \(used.joined(separator: ", "))").textRole(.footnote).foregroundStyle(ThemeColor.dim)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, Space.xs)
    }

    @ViewBuilder
    private func toolChips(_ tools: [ToolRef]) -> some View {
        if !tools.isEmpty {
            Text(tools.map { $0.owned ? $0.name : "\($0.name) (not owned)" }.joined(separator: " · "))
                .textRole(.footnote).foregroundStyle(tools.contains { !$0.owned } ? ThemeColor.warning : ThemeColor.dim)
        }
    }
}
