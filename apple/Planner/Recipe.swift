import SharedUI
import SwiftUI

/// A meal's recipe (GET /api/recipes/<id>): the ingredient lines as written, then sections of Markdown bullets
/// (instructions, storage, notes). Read-only here; it's edited on the web page.
struct Recipe: Codable, Hashable {
    /// shown: the line with the US amount its grams are close to ("454 g (~1 lb) beef"); nil when nothing is added.
    struct RecipeLine: Codable, Hashable { var group: String?; var text: String; var shown: String? }
    struct RecipePart: Codable, Hashable { var title: String; var body: String }
    var id: Int
    var name: String
    var summary: String?
    var serves: String?
    var activeTime: String?
    var totalTime: String?
    var ingredients: [RecipeLine]?
    var sections: [RecipePart]?

    /// "serves 4 · 35 min total", or empty.
    var facts: String {
        [serves.map { $0.isEmpty ? "" : "serves \($0)" }, activeTime.map { $0.isEmpty ? "" : "\($0) active" }, totalTime.map { $0.isEmpty ? "" : "\($0) total" }]
            .compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// One line of a section's Markdown bullets: how deep it's nested and its text with the "- " taken off. A [[meal]]
/// link shows as its name.
struct BulletLine: Hashable {
    var depth: Int
    var text: String

    static func lines(_ body: String) -> [BulletLine] {
        body.split(separator: "\n").compactMap { raw in
            let indent = raw.prefix { $0 == " " }.count
            var text = raw.trimmingCharacters(in: .whitespaces)
            if text.hasPrefix("- ") || text.hasPrefix("* ") { text.removeFirst(2) }
            text = text.replacingOccurrences(of: "[[", with: "").replacingOccurrences(of: "]]", with: "")
            return text.isEmpty ? nil : BulletLine(depth: indent / 2, text: text)
        }
    }

    var attributed: AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }
}

/// What a prep row opens: the step in full (with each amount, anything to know and which meals it's for), then the
/// recipe that says how it's made, when there is one.
struct PrepStepScreen: View {
    var planner: Planner
    var task: PrepTask
    var dayLabel: String
    @State private var recipe: Recipe?
    @State private var error: String?

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack(spacing: Space.s) {
                        Text(task.short ?? task.text).textRole(.callout).monospacedDigit().foregroundStyle(ThemeColor.text)
                        if task.isThaw { Chip("From the freezer", tone: .info) }
                        if task.done { Chip("Done", tone: .done) }
                    }
                    if let warning = task.warning, !warning.isEmpty { Text(warning).textRole(.footnote).foregroundStyle(ThemeColor.warning) }
                    Text(task.text).textRole(.footnote).foregroundStyle(ThemeColor.text)
                    if let all = task.allShort { Text("Ticking this step counts for all meals: \(all).").textRole(.footnote).foregroundStyle(ThemeColor.dim) }
                    if let amounts = task.amounts, amounts.count > 1 {
                        ForEach(amounts, id: \.self) { Text("• \($0)").textRole(.footnote).foregroundStyle(ThemeColor.text) }
                    }
                    if !task.note.isEmpty { Text(task.note).textRole(.footnote).foregroundStyle(ThemeColor.text) }
                    ForEach(Array((task.steps ?? []).enumerated()), id: \.offset) { index, step in
                        Text("\(index + 1). \(step)").textRole(.footnote).foregroundStyle(ThemeColor.text)
                    }
                    if let serve = task.serve, !serve.isEmpty { Text("On the day: \(serve)").textRole(.footnote).foregroundStyle(ThemeColor.text) }
                    if let tools = task.tools, !tools.isEmpty {
                        Text("Tools: " + tools.map { $0.owned ? $0.name : "\($0.name) (not owned)" }.joined(separator: ", "))
                            .textRole(.footnote)
                            .foregroundStyle(tools.contains { !$0.owned } ? ThemeColor.warning : ThemeColor.dim)
                    }
                    if let forText = task.forText { Text(forText).textRole(.footnote).foregroundStyle(ThemeColor.dim) }
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, Space.s)
            } header: {
                SectionLabel(dayLabel.isEmpty ? "How it's made" : "\(dayLabel) · this step")
            }
            .listRowBackground(ThemeColor.card.view)

            if let recipe { recipeSections(recipe) }
            if let error {
                Text(error).textRole(.footnote).foregroundStyle(ThemeColor.warning).listRowBackground(Color.clear)
            }
        }
        #if os(iOS)
        .listStyle(.insetGrouped)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .listSurface()
        .navigationTitle(task.recipeName ?? task.name)
        .overlay { if task.recipeId != nil, recipe == nil, error == nil { ProgressView() } }
        .task {
            guard let id = task.recipeId, recipe == nil else { return }
            do { recipe = try await planner.recipe(id) } catch { self.error = Failure.message(error, unreachable: "Can't reach the server, so the recipe can't be shown.") }
        }
    }

    @ViewBuilder
    private func recipeSections(_ recipe: Recipe) -> some View {
        if !(recipe.summary ?? "").isEmpty || !recipe.facts.isEmpty {
            Section {
                VStack(alignment: .leading, spacing: Space.xs) {
                    if let summary = recipe.summary, !summary.isEmpty { Text(BulletLine(depth: 0, text: summary).attributed).textRole(.footnote).foregroundStyle(ThemeColor.text) }
                    if !recipe.facts.isEmpty { Text(recipe.facts).textRole(.footnote).foregroundStyle(ThemeColor.dim) }
                }
                .padding(.vertical, Space.xs)
            } header: {
                SectionLabel(recipe.name)
            }
            .listRowBackground(ThemeColor.card.view)
        }
        if let lines = recipe.ingredients, !lines.isEmpty {
            Section {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    Text(BulletLine(depth: 0, text: line.shown ?? line.text).attributed).textRole(.footnote).foregroundStyle(ThemeColor.text)
                }
            } header: {
                SectionLabel("Ingredients")
            }
            .listRowBackground(ThemeColor.card.view)
        }
        ForEach(Array((recipe.sections ?? []).filter { !$0.body.isEmpty }.enumerated()), id: \.offset) { _, section in
            Section {
                ForEach(Array(BulletLine.lines(section.body).enumerated()), id: \.offset) { _, line in
                    Text(line.attributed)
                        .textRole(.footnote)
                        .foregroundStyle(ThemeColor.text)
                        .padding(.leading, Space.l * CGFloat(line.depth))
                }
            } header: {
                SectionLabel(section.title)
            }
            .listRowBackground(ThemeColor.card.view)
        }
    }
}
