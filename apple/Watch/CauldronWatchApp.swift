import SharedUI
import SwiftUI

@main
struct CauldronWatchApp: App {
    @State private var store = WatchStore()

    init() {
        // Drawn wherever no .themeOnly reaches.
        SharedTheme.appDefault = .cauldron
    }

    var body: some Scene {
        WindowGroup {
            WatchList(store: store).themeOnly(.cauldron).checkBoxStyle(.cauldronTick())
        }
    }
}

struct WatchList: View {
    var store: WatchStore
    @Environment(\.scenePhase) private var scenePhase
    /// The corner of a list row on the Watch: rounder than a card, to sit with the screen's own corners.
    private let rowRadius: CGFloat = 14

    var body: some View {
        NavigationStack {
            List {
                ForEach(store.groups) { group in
                    Section {
                        ForEach(group.items) { item in
                            Button { store.tap(item) } label: { row(item) }
                                .listRowBackground(RoundedRectangle(cornerRadius: rowRadius, style: .continuous).fill(ThemeColor.raised))
                        }
                    } header: {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(group.title).font(.footnote.weight(.semibold)).foregroundStyle(ThemeColor.accent)
                            if let holds = group.aisleHolds {
                                Text(holds).font(.caption2).foregroundStyle(ThemeColor.dim).textCase(nil).lineLimit(2)
                            }
                        }
                    }
                }
                Section {} footer: {
                    Text(footer).font(.footnote).foregroundStyle(ThemeColor.dim).frame(maxWidth: .infinity)
                }
            }
            .navigationTitle("Shopping")
            .containerBackground(Theme.bg.gradient, for: .navigation)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { store.settle() } else { store.finishAll() }
        }
    }

    private func row(_ item: Item) -> some View {
        HStack(spacing: Space.m) {
            let crossed = store.kept.contains(item.id)
            CheckBoxMark(isOn: crossed || store.ticked.contains(item.id))
            VStack(alignment: .leading, spacing: 1) {
                Text(item.name).font(.title3.weight(.medium)).foregroundStyle(crossed ? ThemeColor.dim : ThemeColor.text)
                    .strikethrough(crossed, color: Theme.muted)
                let detail = [item.qtyShown ?? item.qty, item.note].filter { !$0.isEmpty }.joined(separator: " · ")
                if !detail.isEmpty {
                    Text(detail).font(.footnote).foregroundStyle(ThemeColor.dim)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: Target.minimum, alignment: .leading)
        .padding(.vertical, Space.xs)
    }

    private var footer: String {
        guard let updated = store.updated else { return "Open Cauldron on your iPhone to load the list." }
        let time = "updated " + updated.formatted(date: .omitted, time: .shortened)
        return store.groups.isEmpty ? "Nothing on the list.\n\(time)" : time
    }
}
