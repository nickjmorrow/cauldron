import SharedUI
import SwiftUI

/// The supplements: what's taken at breakfast, at dinner and at bedtime, each with how much, how many times a day and
/// whether it goes with food, then the ones taken sometimes, suggested and stopped. A tap opens the supplement, where
/// each change saves as it's made, the same changes as the web page's list.
struct SupplementsScreen: View {
    var planner: Planner
    @State private var editing: Supplement?
    @State private var showOthers = false
    @State private var stopping: Supplement?     // asked why it was stopped
    @State private var stopReason = ""
    @Environment(\.scenePhase) private var scenePhase

    private var taking: [Supplement] { planner.supplements.filter { $0.status == "taking" } }

    var body: some View {
        List {
            ForEach(SupplementChoices.times, id: \.0) { time, label in
                let list = taking.filter { $0.time == time }
                if !list.isEmpty {
                    Section {
                        ForEach(list) { row($0) }
                    } header: {
                        SectionLabel(label, count: list.count)
                    }
                    .listRowBackground(ThemeColor.card.view)
                }
            }
            let others = planner.supplements.filter { $0.status != "taking" }
            if !others.isEmpty {
                // Folded under SharedUI's collapsible section label, so each supplement stays a list row of its own
                // (its swipe actions and menu work) rather than sitting inside one disclosure row.
                Section {
                    if showOthers {
                        ForEach(SupplementChoices.statuses.dropFirst(), id: \.0) { status, label in
                            let list = others.filter { $0.status == status }
                            if !list.isEmpty {
                                Text(label).textRole(.label).foregroundStyle(ThemeColor.dim)
                                    .accessibilityAddTraits(.isHeader)
                                ForEach(list) { row($0) }
                            }
                        }
                    }
                } header: {
                    CollapsibleSectionLabel("Not taking every day", count: others.count, isExpanded: $showOthers).textCase(nil)
                }
                .listRowBackground(ThemeColor.card.view)
            }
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
            if planner.supplements.isEmpty {
                if planner.loading { ProgressView() } else { EmptyState("No supplements yet", systemImage: "pills", message: "Add them on the web page.") }
            }
        }
        .refreshable { await planner.loadSupplements() }
        .task { await planner.loadSupplements() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await planner.loadSupplements() } } }
        .alert("Why did you stop \(stopping?.name ?? "it")?", isPresented: Binding(get: { stopping != nil }, set: { if !$0 { stopping = nil } })) {
            TextField("Reason (optional)", text: $stopReason)
            Button("Stop") {
                if let s = stopping { setStatus(s, "stopped", reason: stopReason.trimmingCharacters(in: .whitespacesAndNewlines)) }
                stopping = nil
            }
            Button("Cancel", role: .cancel) { stopping = nil }
        }
        .sheet(item: $editing) { s in
            SupplementSheet(planner: planner, id: s.id)
                .sharedTheme(.cauldron)
            #if os(iOS)
                .themedSheet()
            #endif
        }
    }

    private func row(_ s: Supplement) -> some View {
        Button { editing = s } label: {
            ListRowFrame {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    Text(s.name).textRole(.body, weight: .semibold).foregroundStyle(ThemeColor.text)
                    if !s.amount.isEmpty { Text(s.amount).textRole(.callout).foregroundStyle(ThemeColor.text) }
                    if s.status == "stopped", !s.reason.isEmpty {
                        Text("Stopped: \(s.reason)").textRole(.footnote).foregroundStyle(ThemeColor.dim)
                    } else if s.status == "suggested", !s.note.isEmpty {
                        Text(s.note).textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(3)
                    }
                }
                Spacer(minLength: Space.s)
                VStack(alignment: .trailing, spacing: Space.xs) {
                    Chip(s.perDay == 1 ? "1× a day" : "\(s.perDay)× a day", tone: s.perDay > 1 ? .accent : .neutral)
                    if s.withFood { Chip("With food", systemImage: "fork.knife", tone: .info) }
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens it to change. Swipe or touch and hold to change its status")
        // One step to change the status: swipe, or touch and hold for every status.
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            if s.status != "stopped" {
                Button { ask(s) } label: { Label("Stop", systemImage: "stop.circle") }
                    .tint(ThemeColor.danger)
            }
        }
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if s.status != "taking" {
                Button { setStatus(s, "taking") } label: { Label("Taking", systemImage: "checkmark.circle") }
                    .tint(ThemeColor.done)
            } else {
                Button { setStatus(s, "sometimes") } label: { Label("Sometimes", systemImage: "circle.lefthalf.filled") }
                    .tint(ThemeColor.info)
            }
        }
        .contextMenu {
            ForEach(SupplementChoices.statuses, id: \.0) { status, label in
                Button {
                    if status == "stopped" { ask(s) } else { setStatus(s, status) }
                } label: {
                    if s.status == status { Label(label, systemImage: "checkmark") } else { Text(label) }
                }
                .disabled(s.status == status)
            }
        }
    }

    private func ask(_ s: Supplement) {
        stopReason = s.reason
        stopping = s
    }

    private func setStatus(_ s: Supplement, _ status: String, reason: String? = nil) {
        var fields: [String: Any] = ["status": status]
        if let reason { fields["reason"] = reason }
        Task {
            await planner.change(s.id, fields) {
                $0.status = status
                if let reason { $0.reason = reason }
            }
        }
    }
}

/// One supplement, every part of taking it changeable; each change saves as it's made (text when you're done typing).
private struct SupplementSheet: View {
    var planner: Planner
    var id: Int
    @Environment(\.dismiss) private var dismiss
    @State private var amount = ""
    @State private var reason = ""
    @FocusState private var focused: Field?
    private enum Field { case amount, reason }

    private var s: Supplement? { planner.supplements.first { $0.id == id } }

    var body: some View {
        NavigationStack {
            Form {
                if let s {
                    if !s.product.isEmpty {
                        Section { Text(s.product).textRole(.callout).foregroundStyle(ThemeColor.dim) }
                            .listRowBackground(ThemeColor.card.view)
                    }
                    Section("Each time") {
                        TextField("Amount, e.g. 1 capsule", text: $amount)
                            .focused($focused, equals: .amount)
                            .onSubmit { saveAmount() }
                        StepperRow(s.often, value: Binding(get: { s.perDay }, set: { n in save(["perDay": n]) { $0.perDay = n } }),
                                   in: 1...SupplementChoices.maxPerDay)
                        PickerRow("When", selection: Binding(get: { s.time }, set: { t in save(["time": t]) { $0.time = t } }),
                                  options: SupplementChoices.times.map(\.0)) { SupplementChoices.label($0, in: SupplementChoices.times) }
                        ToggleRow("With food", isOn: Binding(get: { s.withFood }, set: { on in save(["withFood": on]) { $0.withFood = on } }))
                    }
                    .listRowBackground(ThemeColor.card.view)
                    Section {
                        PickerRow("Status", selection: Binding(get: { s.status }, set: { st in save(["status": st]) { $0.status = st } }),
                                  options: SupplementChoices.statuses.map(\.0)) { SupplementChoices.label($0, in: SupplementChoices.statuses) }
                        if s.status == "stopped" {
                            TextField("Why you stopped", text: $reason, axis: .vertical)
                                .focused($focused, equals: .reason)
                                .onSubmit { saveReason() }
                        }
                    }
                    .listRowBackground(ThemeColor.card.view)
                    if !s.note.isEmpty {
                        Section("Note") { Text(s.note).textRole(.callout).foregroundStyle(ThemeColor.dim) }
                            .listRowBackground(ThemeColor.card.view)
                    }
                    if let error = planner.error {
                        Text(error).textRole(.footnote).foregroundStyle(ThemeColor.warning).listRowBackground(Color.clear)
                    }
                }
            }
            #if os(macOS)
            .formStyle(.grouped)
            .frame(minWidth: 420, minHeight: 420)
            #endif
            .listSurface()
            .rowsInList()
            .navigationTitle(s?.name ?? "Supplement")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        saveAmount()
                        saveReason()
                        dismiss()
                    }
                    .fontWeight(.semibold).tint(ThemeColor.accent)
                }
            }
            .onAppear {
                amount = s?.amount ?? ""
                reason = s?.reason ?? ""
            }
            .onChange(of: focused) { old, _ in
                if old == .amount { saveAmount() }
                if old == .reason { saveReason() }
            }
        }
    }

    private func save(_ fields: [String: Any], _ apply: @escaping (inout Supplement) -> Void) {
        Task { await planner.change(id, fields, showing: apply) }
    }

    private func saveAmount() {
        let text = amount.trimmingCharacters(in: .whitespacesAndNewlines)
        if let s, text != s.amount { save(["amount": text]) { $0.amount = text } }
    }

    private func saveReason() {
        let text = reason.trimmingCharacters(in: .whitespacesAndNewlines)
        if let s, s.status == "stopped", text != s.reason { save(["reason": text]) { $0.reason = text } }
    }
}
