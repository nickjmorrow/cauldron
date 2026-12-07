import SharedUI
import SwiftUI

@main
struct CauldronApp: App {
    @State private var store: Store
    @State private var planner: Planner
    /// Kept alive for the life of the app so check-offs from the Watch arrive even when no screen is showing.
    private let watch: PhoneSession

    init() {
        // Drawn wherever no .sharedTheme reaches.
        SharedTheme.appDefault = .cauldron
        let store = Store()
        _store = State(initialValue: store)
        _planner = State(initialValue: Planner { store.serverURL })
        watch = PhoneSession(store: store)
    }

    var body: some Scene {
        WindowGroup {
            TabView {
                Tab("Shopping", systemImage: "cart") { ListScreen(store: store, planner: planner) }
                Tab("Prep", systemImage: "frying.pan") {
                    NavigationStack {
                        PrepScreen(planner: planner)
                            .navigationTitle("Prep")
                            .toolbarBackground(Theme.bg, for: .navigationBar)
                            .toolbar { ToolbarItem(placement: .topBarTrailing) { UndoButton() } }
                    }
                }
                Tab("Supplements", systemImage: "pills") {
                    NavigationStack {
                        SupplementsScreen(planner: planner)
                            .navigationTitle("Supplements")
                            .toolbarBackground(Theme.bg, for: .navigationBar)
                            .toolbar { ToolbarItem(placement: .topBarTrailing) { UndoButton() } }
                    }
                }
            }
            .sharedTheme(.cauldron)
            .undoHost()
            // Every tick is a to-do's square tick (Cauldron's check boxes are square).
            .checkBoxStyle(.cauldronTick())
        }
    }
}
