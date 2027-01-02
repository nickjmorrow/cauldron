import SharedUI
import SwiftUI

/// A recipe read at the counter: large type, what it makes up top, jumps to each part, ingredients by group with the
/// amounts in their own column, the instructions as numbered cards with times and doneness cues standing out, and the
/// long parts folded until wanted. `lead` draws above it (a prep step); `id` is nil when there's no recipe to read.
struct RecipeReader<Lead: View>: View {
    var planner: Planner
    var id: Int?
    @ViewBuilder var lead: Lead
    @State private var recipe: Recipe?
    @State private var error: String?
    /// The parts folded or unfolded by hand; the rest follow the recipe.
    @State private var folds: [String: Bool] = [:]

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: Space.xl) {
                    lead
                    if let layout = recipe?.reading {
                        header(layout, proxy: proxy)
                        ForEach(layout.blocks.filter(\.warning)) { block($0) }
                        if !layout.ingredients.isEmpty { ingredients(layout.ingredients).id(Self.ingredientsID) }
                        ForEach(layout.blocks.filter { !$0.warning }) { block($0) }
                    }
                    if let error {
                        Text(error).textRole(.body).foregroundStyle(ThemeColor.warning)
                    } else if id != nil, recipe == nil {
                        ProgressView().frame(maxWidth: .infinity)
                    }
                }
                .frame(maxWidth: 720, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding(Space.l)
            }
            #if DEBUG
                // `-recipeAt ingredients` (or a section's id) starts there, for screenshots.
                .onChange(of: recipe) {
                    guard let target = UserDefaults.standard.string(forKey: "recipeAt") else { return }
                    folds[target] = true
                    Task {
                        try? await Task.sleep(for: .seconds(1))
                        proxy.scrollTo(target, anchor: .top)
                    }
                }
            #endif
        }
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .sharedTextScale(1.15)
        #else
        .sharedTextScale(1.35)
        #endif
        .screenSurface()
        .textSelection(.enabled)
        .task {
            guard let id, recipe == nil else { return }
            do { recipe = try await planner.recipe(id) } catch { self.error = Failure.message(error, unreachable: "Can't reach the server, so the recipe can't be shown.") }
        }
    }

    private static var ingredientsID: String { "ingredients" }

    private func header(_ layout: RecipeLayout, proxy: ScrollViewProxy) -> some View {
        VStack(alignment: .leading, spacing: Space.m) {
            if let name = recipe?.name { Text(name).textRole(.title).foregroundStyle(ThemeColor.text) }
            if !layout.facts.isEmpty {
                FlowLayout { ForEach(layout.facts, id: \.self) { Chip($0, tone: .accent, size: .large) } }
            }
            ForEach(layout.summary, id: \.self) { Text(text($0.runs)).textRole(.body).foregroundStyle(ThemeColor.text) }
            FlowLayout {
                if !layout.ingredients.isEmpty { jump("Ingredients", to: Self.ingredientsID, proxy: proxy) }
                ForEach(layout.blocks.filter { !$0.warning }) { jump($0.title, to: $0.id, proxy: proxy) }
            }
        }
    }

    private func jump(_ title: String, to target: String, proxy: ScrollViewProxy) -> some View {
        Button(title) {
            if target != Self.ingredientsID { folds[target] = true }
            proxy.scrollTo(target, anchor: .top)
        }
        .buttonStyle(.secondary)
    }

    private func ingredients(_ groups: [LayoutGroup]) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            SectionLabel("Ingredients")
            ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                Card {
                    VStack(alignment: .leading, spacing: Space.m) {
                        if !group.title.isEmpty { Text(group.title).textRole(.headline).foregroundStyle(ThemeColor.accent) }
                        ForEach(Array(group.lines.enumerated()), id: \.offset) { index, line in
                            if index > 0 { Divider() }
                            IngredientRow(amount: line.amount, thing: text(line.runs), note: note(line))
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    private func note(_ line: LayoutIngredient) -> AttributedString? {
        let note = text(line.note)
        if line.optional { return note.characters.isEmpty ? "optional" : "optional · " + note }
        return note.characters.isEmpty ? nil : note
    }

    private func block(_ block: LayoutBlock) -> some View {
        let isOpen = Binding(get: { folds[block.id] ?? block.open }, set: { folds[block.id] = $0 })
        return VStack(alignment: .leading, spacing: Space.s) {
            CollapsibleSectionLabel(block.title, isExpanded: isOpen)
            if isOpen.wrappedValue {
                if block.kind == "steps" {
                    ForEach(block.steps, id: \.number) { step($0) }
                } else {
                    Card {
                        VStack(alignment: .leading, spacing: Space.s) {
                            if block.warning { Label("From last time", systemImage: "exclamationmark.triangle").textRole(.headline).foregroundStyle(ThemeColor.warning) }
                            ForEach(Array(block.lines.enumerated()), id: \.offset) { _, line in bullet(line) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
        }
        .id(block.id)
    }

    private func step(_ step: LayoutStep) -> some View {
        Card {
            HStack(alignment: .top, spacing: Space.m) {
                Text("\(step.number)")
                    .textRole(.figureMedium)
                    .foregroundStyle(ThemeColor.onAccent)
                    .frame(minWidth: Target.minimum, minHeight: Target.minimum)
                    .background(ThemeColor.accent, in: RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
                    .accessibilityLabel("Step \(step.number)")
                VStack(alignment: .leading, spacing: Space.s) {
                    if !step.title.isEmpty { Text(step.title).textRole(.headline).foregroundStyle(ThemeColor.text) }
                    Text(text(step.runs)).textRole(.body).foregroundStyle(ThemeColor.text)
                    ForEach(Array(step.notes.enumerated()), id: \.offset) { _, line in bullet(line) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func bullet(_ line: LayoutLine) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.s) {
            Text("•").textRole(.body).foregroundStyle(ThemeColor.dim).accessibilityHidden(true)
            Text(text(line.runs)).textRole(.body).foregroundStyle(ThemeColor.text)
        }
        .padding(.leading, Space.l * CGFloat(line.depth))
    }

    /// Bold as written; a time or temperature bold in the accent; a doneness cue in italics, underlined.
    private func text(_ runs: [LayoutRun]) -> AttributedString {
        runs.reduce(into: AttributedString()) { out, run in
            var piece = AttributedString(run.text)
            var intent: InlinePresentationIntent = []
            if run.bold == true || run.time == true { intent.insert(.stronglyEmphasized) }
            if run.cue == true {
                intent.insert(.emphasized)
                piece.underlineStyle = .single
            }
            piece.inlinePresentationIntent = intent
            if run.time == true { piece.foregroundColor = Theme.sun }
            if let url = run.url { piece.link = URL(string: url) }
            out += piece
        }
    }
}

/// An amount in its own column beside what it is, so the amounts read straight down; one above the other at the largest
/// text sizes.
private struct IngredientRow: View {
    var amount: String
    var thing: AttributedString
    var note: AttributedString?
    @Environment(\.dynamicTypeSize) private var typeSize
    #if os(macOS)
        @ScaledMetric private var column = 112.0
    #else
        @ScaledMetric private var column = 84.0
    #endif

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Space.xxs)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Space.m))
        layout {
            if !amount.isEmpty {
                Text(amount).textRole(.body, weight: .bold).monospacedDigit().foregroundStyle(ThemeColor.text)
                    .frame(width: typeSize.isAccessibilitySize ? nil : column, alignment: .leading)
            }
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text(thing).textRole(.body).foregroundStyle(ThemeColor.text)
                if let note { Text(note).textRole(.callout).foregroundStyle(ThemeColor.dim) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}
