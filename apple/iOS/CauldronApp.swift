import SharedUI
import SwiftUI

@main
struct CauldronApp: App {
    @State private var store: Store
    @State private var planner: Planner
    /// Kept alive for the life of the app so check-offs from the Watch arrive even when no screen is showing.
    private let watch: PhoneSession
    /// The tab shown. Debug builds open the one a launch argument names (`-screen prep`, `prepMeals`, `prepTools`), so a
    /// headless simulator can be screenshotted on any screen without tapping.
    @State private var tab = DebugScreen.initial.tab
    /// How many times the Prep tab has been left: Prep puts its suggested filter back each time.
    @State private var prepVisit = 0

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
            TabView(selection: $tab) {
                Tab("Shopping", systemImage: "cart", value: 0) { ListScreen(store: store, planner: planner) }
                Tab("Prep", systemImage: "frying.pan", value: 1) {
                    NavigationStack {
                        PrepScreen(planner: planner, visit: prepVisit, guidePage: DebugScreen.initial.guidePage)
                            .navigationTitle("Prep")
                            .toolbarBackground(Theme.bg, for: .navigationBar)
                            .toolbar { ToolbarItem(placement: .topBarTrailing) { UndoButton() } }
                    }
                }
                Tab("Supplements", systemImage: "pills", value: 2) {
                    NavigationStack {
                        SupplementsScreen(planner: planner)
                            .navigationTitle("Supplements")
                            .toolbarBackground(Theme.bg, for: .navigationBar)
                            .toolbar { ToolbarItem(placement: .topBarTrailing) { UndoButton() } }
                    }
                }
            }
            .onChange(of: tab) { old, _ in if old == 1 { prepVisit += 1 } }
            .sharedTheme(.cauldron)
            .undoHost()
            // Every tick is a to-do's square tick (Cauldron's check boxes are square).
            .checkBoxStyle(.cauldronTick())
        }
    }
}

/// Which screen a Debug build opens on (`-screen …` on the launch line); Release builds always open on the list.
enum DebugScreen {
    case list, prep, prepMeals, prepTools

    static var initial: DebugScreen {
        #if DEBUG
            switch UserDefaults.standard.string(forKey: "screen") {
            case "prep": return .prep
            case "prepMeals": return .prepMeals
            case "prepTools": return .prepTools
            default: return .list
            }
        #else
            return .list
        #endif
    }

    var tab: Int { self == .list ? 0 : 1 }
    var guidePage: PrepGuideScreen.Page? {
        switch self {
        case .prepMeals: .meals
        case .prepTools: .tools
        default: nil
        }
    }
}
