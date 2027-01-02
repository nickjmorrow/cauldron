import SharedUI
import SwiftUI

/// A meal's recipe (GET /api/recipes/<id>). `layout` is the same recipe laid out for reading while cooking
/// (lib/recipe-view.ts); nil from an older server, which gets the lines as written. Read-only here; it's edited on the
/// web page.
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
    var layout: RecipeLayout?

    /// The layout to draw: the server's, or the lines as written when it sends none.
    var reading: RecipeLayout {
        if let layout { return layout }
        let groups = (ingredients ?? []).reduce(into: [LayoutGroup]()) { groups, line in
            let item = LayoutIngredient(amount: "", runs: [LayoutRun(text: BulletLine.plain(line.shown ?? line.text))], note: [], optional: false)
            if groups.last?.title == line.group ?? "" { groups[groups.count - 1].lines.append(item) } else { groups.append(LayoutGroup(title: line.group ?? "", lines: [item])) }
        }
        let blocks = (sections ?? []).filter { !$0.body.isEmpty }.enumerated().map { index, part in
            let lines = BulletLine.lines(part.body).map { LayoutLine(runs: [LayoutRun(text: $0.text)], depth: $0.depth) }
            return LayoutBlock(id: "part-\(index)", title: part.title, kind: "bullets", open: true, warning: false, steps: [], lines: lines)
        }
        let summary = (summary ?? "").isEmpty ? [] : [LayoutLine(runs: [LayoutRun(text: BulletLine.plain(summary ?? ""))], depth: 0)]
        return RecipeLayout(facts: facts.isEmpty ? [] : facts.components(separatedBy: " · "), summary: summary, ingredients: groups, blocks: blocks)
    }

    /// "serves 4 · 35 min total", or empty.
    var facts: String {
        [serves.map { $0.isEmpty ? "" : "serves \($0)" }, activeTime.map { $0.isEmpty ? "" : "\($0) active" }, totalTime.map { $0.isEmpty ? "" : "\($0) total" }]
            .compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// A piece of a line and how to show it. `time`: a duration or temperature. `cue`: what done looks like.
struct LayoutRun: Codable, Hashable {
    var text: String
    var bold: Bool?
    var time: Bool?
    var cue: Bool?
    var url: String?
}

struct LayoutLine: Codable, Hashable { var runs: [LayoutRun]; var depth: Int }
struct LayoutIngredient: Codable, Hashable { var amount: String; var runs: [LayoutRun]; var note: [LayoutRun]; var optional: Bool }
struct LayoutGroup: Codable, Hashable { var title: String; var lines: [LayoutIngredient] }
struct LayoutStep: Codable, Hashable { var number: Int; var title: String; var runs: [LayoutRun]; var notes: [LayoutLine] }

/// A section: numbered steps or bullets. `open` starts unfolded; `warning` is last time's trouble.
struct LayoutBlock: Codable, Hashable, Identifiable {
    var id: String
    var title: String
    var kind: String
    var open: Bool
    var warning: Bool
    var steps: [LayoutStep]
    var lines: [LayoutLine]
}

struct RecipeLayout: Codable, Hashable {
    var facts: [String]
    var summary: [LayoutLine]
    var ingredients: [LayoutGroup]
    var blocks: [LayoutBlock]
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
            text = plain(text)
            return text.isEmpty ? nil : BulletLine(depth: indent / 2, text: text)
        }
    }

    /// Without the Markdown marks a plain line would show.
    static func plain(_ text: String) -> String {
        text.replacingOccurrences(of: "[[", with: "").replacingOccurrences(of: "]]", with: "").replacingOccurrences(of: "**", with: "")
    }
}

/// What a prep row opens: the step in full (with each amount, anything to know and which meals it's for), then the
/// recipe that says how it's made, when there is one.
struct PrepStepScreen: View {
    var planner: Planner
    var task: PrepTask
    @State private var showsDetails = false

    var body: some View {
        RecipeReader(planner: planner, id: task.recipeId) { stepCard }
            .navigationTitle(task.recipeName ?? task.name)
    }

    private var stepCard: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            SectionLabel(task.recipeId == nil ? "How it's made" : "This step")
            Card {
                VStack(alignment: .leading, spacing: Space.s) {
                    if let short = task.short {
                        HStack(spacing: Space.s) {
                            Text(short).textRole(.headline).monospacedDigit().foregroundStyle(ThemeColor.text)
                            if task.isThaw { Chip("From the freezer", tone: .info) }
                        }
                    }
                    if let warning = task.warning, !warning.isEmpty { Label(warning, systemImage: "exclamationmark.triangle").textRole(.callout).foregroundStyle(ThemeColor.warning) }
                    Text(task.text).textRole(.body).foregroundStyle(ThemeColor.text)
                    if let line = task.batchLine { Text(line).textRole(.callout).foregroundStyle(ThemeColor.dim) }
                    // A recipe below says how; the step's own amounts, steps and tools fold so it starts near the top.
                    if task.recipeId == nil {
                        details
                    } else {
                        CollapsibleSectionLabel("Step details", isExpanded: $showsDetails)
                        if showsDetails { details }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private var details: some View {
        if let amounts = task.amounts, amounts.count > 1 {
            ForEach(amounts, id: \.self) { Text("• \($0)").textRole(.body).foregroundStyle(ThemeColor.text) }
        }
        if !task.note.isEmpty { Text(task.note).textRole(.body).foregroundStyle(ThemeColor.text) }
        ForEach(Array((task.steps ?? []).enumerated()), id: \.offset) { index, step in
            Text("\(index + 1). \(step)").textRole(.body).foregroundStyle(ThemeColor.text)
        }
        if let serve = task.serve, !serve.isEmpty { Text("On the day: \(serve)").textRole(.body).foregroundStyle(ThemeColor.text) }
        if let tools = task.tools, !tools.isEmpty {
            Text("Tools: " + tools.map { $0.owned ? $0.name : "\($0.name) (not owned)" }.joined(separator: ", "))
                .textRole(.callout)
                .foregroundStyle(tools.contains { !$0.owned } ? ThemeColor.warning : ThemeColor.dim)
        }
        if let forText = task.forText { Text(forText).textRole(.callout).foregroundStyle(ThemeColor.dim) }
    }
}

/// A recipe on its own: what a meal cooked on the day opens.
struct RecipeScreen: View {
    var planner: Planner
    var id: Int
    var title: String

    var body: some View {
        RecipeReader(planner: planner, id: id) { EmptyView() }
            .navigationTitle(title)
    }
}
