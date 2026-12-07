import SharedUI
import SwiftUI

/// A staple (GET /api/staples): something kept in the house that no usual meal accounts for. `status` is kept (his),
/// suggested (an idea awaiting a yes or no) or dropped; `reason` says why it was suggested.
struct Staple: Codable, Identifiable, Hashable {
    var id: Int
    var name: String
    var group: String
    var buy: String
    var checkEvery: Int
    var status: String
    var reason: String

    /// The groups, in the order they show (the server's STAPLE_GROUPS).
    static let groups = ["Pantry", "Spices & seasonings", "Fridge", "Freezer", "Baking", "For hosting"]
}

extension Planner {
    func loadStaples() async { await sendStaples(nil, failing: "Can't reach the server, so your staples may be out of date.") }

    /// Adds a staple he keeps, or changes one (id given). False if the server refused it (a name already there).
    func saveStaple(id: Int?, name: String, group: String, buy: String) async -> Bool {
        let body = try? JSONSerialization.data(withJSONObject: ["name": name, "group": group, "buy": buy])
        let write = id.map { Write(method: "PATCH", path: "/api/staples/\($0)", body: body) } ?? Write(method: "POST", path: "/api/staples", body: body)
        return await sendStaples(write, failing: "Can't reach the server, so that staple wasn't saved.", undoAs: id == nil ? "Add \(name)" : "Edit \(name)")
    }

    func removeStaple(_ id: Int) async {
        await sendStaples(Write(method: "DELETE", path: "/api/staples/\(id)"), failing: "Can't reach the server, so that staple wasn't removed.",
                          undoAs: "Remove \(stapleName(id))")
    }

    /// Keeps a suggestion ("kept") or says no to it ("dropped").
    func setStapleStatus(_ id: Int, _ status: String) async {
        let body = try? JSONSerialization.data(withJSONObject: ["status": status])
        await sendStaples(Write(method: "PATCH", path: "/api/staples/\(id)", body: body), failing: "Can't reach the server, so that wasn't saved.",
                          undoAs: "\(status == "kept" ? "Keep" : "Drop") \(stapleName(id))")
    }

    private func stapleName(_ id: Int) -> String { staples.first { $0.id == id }?.name ?? "Staple" }

    /// Keeps every suggestion, or drops them all.
    func settleSuggestions(keep: Bool) async {
        let body = try? JSONSerialization.data(withJSONObject: ["action": keep ? "acceptAll" : "dropAll"])
        await sendStaples(Write(method: "POST", path: "/api/staples", body: body), failing: "Can't reach the server, so that wasn't saved.",
                          undoAs: keep ? "Keep All Suggestions" : "Drop All Suggestions")
    }
}

/// A suggested staple: its name, group, what to buy and why it's suggested, then No or Keep. (It sits under "Suggested
/// staples", so it carries no tag of its own.)
struct SuggestedStapleRow: View {
    var staple: Staple
    var onKeep: () -> Void
    var onDrop: () -> Void

    var body: some View {
        ListRowFrame {
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text(staple.name).textRole(.callout).foregroundStyle(ThemeColor.text)
                Text([staple.group, staple.buy, staple.reason].filter { !$0.isEmpty }.joined(separator: " · "))
                    .textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(3)
            }
            .padding(.vertical, Space.s)
            Spacer(minLength: Space.s)
            Button("No", action: onDrop)
                .buttonStyle(.secondary(fills: false))
                .accessibilityLabel("Don't keep \(staple.name)")
            Button("Keep", action: onKeep)
                .buttonStyle(.secondary(fills: false))
                .accessibilityLabel("Keep \(staple.name)")
        }
    }
}

/// "Keep all 12" and "Drop all", under the suggestions.
struct SettleSuggestions: View {
    var count: Int
    var planner: Planner

    var body: some View {
        HStack(spacing: Space.m) {
            Button("Keep all \(count)") { Task { await planner.settleSuggestions(keep: true) } }
                .buttonStyle(.secondary)
            Button("Drop all", role: .destructive) { Task { await planner.settleSuggestions(keep: false) } }
                .buttonStyle(.secondary(fills: false))
        }
    }
}

/// The staples he keeps, by group, under any suggested ones to keep or drop: tap one to change it, swipe (or right-click) to remove it, + to add one.
struct StaplesSheet: View {
    var planner: Planner
    @Environment(\.dismiss) private var dismiss
    @State private var editing: Draft?

    struct Draft: Identifiable {
        var stapleId: Int?
        var name = ""
        var group = "Pantry"
        var buy = ""
        var id: String { stapleId.map(String.init) ?? "new" }
    }

    private var kept: [Staple] { planner.staples.filter { $0.status == "kept" } }
    private var suggested: [Staple] { planner.staples.filter { $0.status == "suggested" } }
    private var groups: [String] {
        let used = Set(kept.map(\.group))
        return Staple.groups.filter(used.contains) + used.subtracting(Staple.groups).sorted()
    }

    var body: some View {
        NavigationStack {
            List {
                if !suggested.isEmpty {
                    Section {
                        ForEach(suggested) { staple in
                            SuggestedStapleRow(staple: staple) {
                                Task { await planner.setStapleStatus(staple.id, "kept") }
                            } onDrop: {
                                Task { await planner.setStapleStatus(staple.id, "dropped") }
                            }
                            .listRowBackground(ThemeColor.card.view)
                        }
                        SettleSuggestions(count: suggested.count, planner: planner)
                            .listRowBackground(Color.clear)
                    } header: {
                        SectionLabel("Suggested").textCase(nil)
                    } footer: {
                        Text("Things a well-stocked kitchen keeps that your usual meals don't cover. Nothing here counts until you keep it.")
                            .textRole(.footnote).foregroundStyle(ThemeColor.dim)
                    }
                }
                if kept.isEmpty {
                    EmptyState("No staples yet", systemImage: "cabinet",
                               message: "Add things you always keep in the house that your usual meals don't account for.")
                        .listRowBackground(Color.clear)
                }
                ForEach(groups, id: \.self) { group in
                    Section {
                        ForEach(kept.filter { $0.group == group }) { s in
                            Button { editing = Draft(stapleId: s.id, name: s.name, group: s.group, buy: s.buy) } label: {
                                ListRow(s.name, value: s.buy.isEmpty ? nil : s.buy, chevron: true)
                            }
                            .buttonStyle(.plain)
                            .listRowBackground(ThemeColor.card.view)
                            .swipeActions {
                                Button("Remove", role: .destructive) { Task { await planner.removeStaple(s.id) } }
                                    .tint(ThemeColor.danger)
                            }
                            .contextMenu {
                                Button("Remove", systemImage: "trash", role: .destructive) { Task { await planner.removeStaple(s.id) } }
                            }
                        }
                    } header: {
                        SectionLabel(group).textCase(nil)
                    }
                }
                if let error = planner.error {
                    Text(error).textRole(.footnote).foregroundStyle(ThemeColor.warning).listRowBackground(Color.clear)
                }
            }
            #if os(macOS)
            .frame(minWidth: 420, minHeight: 480)
            #endif
            .listSurface()
            .rowsInList()
            .navigationTitle("Staples")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }.fontWeight(.semibold).tint(ThemeColor.accent)
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { editing = Draft() } label: { Image(systemName: "plus") }
                        .accessibilityLabel("Add a staple")
                }
            }
            .sheet(item: $editing) { draft in
                StapleEditor(planner: planner, draft: draft)
                    .sharedTheme(.cauldron)
                #if os(iOS)
                    .themedSheet()
                #endif
            }
        }
        .task { await planner.loadStaples() }
    }
}

/// Adds a staple or changes one: its name, group and what to buy.
private struct StapleEditor: View {
    var planner: Planner
    @State var draft: StaplesSheet.Draft
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name, e.g. olive oil", text: $draft.name)
                    TextField("What to buy, e.g. 1 bottle", text: $draft.buy)
                    PickerRow("Group", selection: $draft.group, options: Staple.groups) { $0 }
                }
                .listRowBackground(ThemeColor.card.view)
                if let error = planner.error {
                    Text(error).textRole(.footnote).foregroundStyle(ThemeColor.warning).listRowBackground(Color.clear)
                }
            }
            #if os(macOS)
            .formStyle(.grouped)
            .frame(minWidth: 380, minHeight: 260)
            #endif
            .listSurface()
            .rowsInList()
            .navigationTitle(draft.stapleId == nil ? "New staple" : "Staple")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        saving = true
                        Task {
                            let name = draft.name.trimmingCharacters(in: .whitespaces)
                            if await planner.saveStaple(id: draft.stapleId, name: name, group: draft.group, buy: draft.buy.trimmingCharacters(in: .whitespaces)) {
                                dismiss()
                            }
                            saving = false
                        }
                    }
                    .fontWeight(.semibold).tint(ThemeColor.accent)
                    .disabled(saving || draft.name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }
}
