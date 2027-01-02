import SharedUI
import SwiftUI

@main
struct CauldronMacApp: App {
    @State private var store: Store
    @State private var planner: Planner

    init() {
        // A new build staged beside this copy goes in before any window opens, and starts in its place.
        if AppUpdate.takeStagedAtLaunch() { exit(0) }
        // Drawn wherever no .sharedTheme reaches (a new window, the Settings window's popovers).
        SharedTheme.appDefault = .cauldron
        let store = Store()
        _store = State(initialValue: store)
        _planner = State(initialValue: Planner { store.serverURL })
        AppUpdate.shared.isBusy = { !store.pending.isEmpty || store.syncing }
        AppUpdate.shared.start()
    }

    var body: some Scene {
        WindowGroup {
            MainView(store: store, planner: planner)
                .sharedTheme(.cauldron)
                // Every tick is a to-do's square tick (Cauldron's check boxes are square).
                .checkBoxStyle(.cauldronTick())
                .frame(minWidth: 760, minHeight: 520)
        }
        .commands {
            CommandGroup(before: .toolbar) {
                Button("Back") { NotificationCenter.default.post(name: .goBack, object: nil) }
                    .keyboardShortcut("[")
            }
            CommandGroup(after: .toolbar) {
                Button("Reload") { NotificationCenter.default.post(name: .reload, object: nil) }
                    .keyboardShortcut("r")
            }
        }
        Settings {
            MacSettings(store: store)
                .sharedTheme(.cauldron)
        }
    }
}

extension Notification.Name {
    static let reload = Notification.Name("CauldronReload")
}

/// The sidebar's places: the native shopping list and prep checklist, and the planner pages, which are the server's web
/// pages until they get native screens.
enum Place: String, CaseIterable, Identifiable {
    case shopping, prep, day, meals, ingredients, supplements, kitchen, targets, review
    var id: String { rawValue }

    var title: String {
        switch self {
        case .shopping: "Shopping"
        case .prep: "Prep"
        case .day: "Day"
        case .meals: "Meals"
        case .ingredients: "Ingredients"
        case .supplements: "Supplements"
        case .kitchen: "Kitchen"
        case .targets: "Targets"
        case .review: "Review"
        }
    }

    var symbol: String {
        switch self {
        case .shopping: "cart"
        case .prep: "frying.pan"
        case .day: "sun.max"
        case .meals: "fork.knife"
        case .ingredients: "carrot"
        case .supplements: "pills"
        case .kitchen: "refrigerator"
        case .targets: "target"
        case .review: "checklist"
        }
    }

    /// The web page shown for a planner place; nil for native screens.
    var webPath: String? {
        switch self {
        case .shopping, .prep: nil
        case .day: "/days"
        default: "/\(rawValue)"
        }
    }
}

struct MainView: View {
    var store: Store
    var planner: Planner
    @SceneStorage("place") private var place: Place = .shopping
    var update = AppUpdate.shared

    var body: some View {
        NavigationSplitView {
            List(selection: Binding(get: { place }, set: { if let p = $0 { place = p } })) {
                Section("Lists") { row(.shopping); row(.prep) }
                Section("Planner") { ForEach(Place.allCases.filter { $0 != .shopping && $0 != .prep }) { row($0) } }
            }
            .navigationSplitViewColumnWidth(min: 170, ideal: 190)
        } detail: {
            Group {
                if let path = place.webPath {
                    if let base = store.serverURL {
                        WebPage(url: base.appending(path: path))
                    } else {
                        Text("Set the server address in Settings (⌘,).").foregroundStyle(ThemeColor.dim)
                    }
                } else if place == .prep {
                    // A stack, so a prep row can open its step and recipe.
                    NavigationStack { PrepScreen(planner: planner) }
                } else {
                    MacShoppingView(store: store, planner: planner)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .screenSurface()
            .navigationTitle(place.title)
            .toolbar {
                if update.ready {
                    // Unobtrusive: it restarts on its own once he stops; this is for now.
                    Button { update.restartNow() } label: {
                        Label(update.waitingToRestart ? "Saving, then restarting…" : "Update ready", systemImage: "arrow.down.circle")
                            .labelStyle(.titleAndIcon)
                    }
                    .help("A new version is installed. Restarts Cauldron onto it, back where you are.")
                    .disabled(update.waitingToRestart)
                }
            }
        }
        .background(WindowKeeper())
        .undoHost()
        .onAppear { BackKey.watch() }
        .onAppear { if let saved = Resume.atLaunch?.place.flatMap(Place.init(rawValue:)) { place = saved } }
        .onChange(of: place, initial: true) { _, p in update.now.place = p.rawValue }
    }

    private func row(_ p: Place) -> some View {
        Label(p.title, systemImage: p.symbol).tag(p)
    }
}

struct MacSettings: View {
    var store: Store
    @State private var url = ""

    var body: some View {
        Form {
            TextField("Server address", text: $url, prompt: Text(Store.defaultServerURL.isEmpty ? "https://…" : Store.defaultServerURL))
            Text("Leave empty to use the built-in address.").textRole(.footnote).foregroundStyle(ThemeColor.dim)
            Button("Save") {
                store.serverOverride = url
                Task { await store.sync() }
                NotificationCenter.default.post(name: .reload, object: nil)
            }
        }
        .padding(Space.xl)
        .frame(width: 420)
        .onAppear { url = store.serverOverride }
    }
}

/// Keeps the window's frame for the restart onto a new build, and puts it back where it was after one.
private struct WindowKeeper: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        DispatchQueue.main.async {
            guard let window = view.window else { return }
            if let frame = Resume.atLaunch?.frame { window.setFrame(NSRectFromString(frame), display: true) }
            context.coordinator.watch(window)
        }
        return view
    }

    func updateNSView(_: NSView, context _: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator {
        private var observers: [NSObjectProtocol] = []

        func watch(_ window: NSWindow) {
            let keep = { [weak window] in
                guard let window else { return }
                MainActor.assumeIsolated { AppUpdate.shared.now.frame = NSStringFromRect(window.frame) }
            }
            keep()
            for name in [NSWindow.didMoveNotification, NSWindow.didResizeNotification] {
                observers.append(NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { _ in keep() })
            }
        }
    }
}
