import SwiftUI

/// Undo and redo for every change (lib/undo.ts on the server). Each change goes out with its own key
/// (`Write.undoable()`); once sent, it is offered to the window's undo manager under a name ("Check Off Milk"), so
/// ⌘Z and Edit ▸ Undo (shake, or the Undo button, on the phone) send that key back to the server to take it back.
/// The server refuses if the rows were changed since (on another device, by Claude), and the refusal is shown like any
/// other. Redo sends the same key again.
@MainActor @Observable
final class Undo {
    static let shared = Undo()

    /// The window's, set by `.undoHost()` at each app's root.
    @ObservationIgnored weak var manager: UndoManager? { didSet { refresh() } }
    /// What the next undo would take back, for the phone's Undo button; nil when nothing can be.
    private(set) var next: String?

    private init() {
        // Text fields register their own typing on the same manager; follow those too.
        NotificationCenter.default.addObserver(forName: .NSUndoManagerCheckpoint, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { Undo.shared.refresh() }
        }
    }

    /// Offers a change the server recorded under `key` to undo, as `name`. `send` delivers the undo or redo request:
    /// queued with the shopping list's other changes, or sent straight away for the planner's.
    func offer(_ key: String?, _ name: String, send: @escaping @MainActor (Write) -> Void) {
        guard let key, let manager else { return }
        register(key, name, redo: false, on: manager, send: send)
        refresh()
    }

    /// Takes back the newest change if it is `key` (an Undo note's button), else that change alone.
    func undo(_ key: String, send: @escaping @MainActor (Write) -> Void) {
        if let manager, manager.canUndo, manager.undoActionName == names[key] {
            manager.undo()
        } else {
            send(.undoStep(key, redo: false))
        }
        refresh()
    }

    func undoNow() {
        manager?.undo()
        refresh()
    }

    @ObservationIgnored private var names: [String: String] = [:]

    private func register(_ key: String, _ name: String, redo: Bool, on manager: UndoManager, send: @escaping @MainActor (Write) -> Void) {
        names[key] = name
        manager.registerUndo(withTarget: self) { undo in
            MainActor.assumeIsolated {
                send(.undoStep(key, redo: redo))
                // Registered while undoing, it becomes the redo (and while redoing, the undo again).
                undo.register(key, name, redo: !redo, on: manager, send: send)
                undo.refresh()
            }
        }
        manager.setActionName(name)
    }

    func refresh() {
        guard let manager, manager.canUndo else { next = nil; return }
        next = manager.undoActionName.isEmpty ? "Undo" : manager.undoActionName
    }
}

extension Write {
    /// The same change with a key of its own, so it can be undone (sent as the Cauldron-Undo header).
    func undoable() -> Write {
        var copy = self
        copy.undo = UUID().uuidString
        return copy
    }

    /// Takes the change recorded under `key` back, or with `redo` makes it again (POST /api/undo).
    static func undoStep(_ key: String, redo: Bool) -> Write {
        Write(method: "POST", path: "/api/undo", body: try? JSONSerialization.data(withJSONObject: ["key": key, "redo": redo]))
    }
}

/// Gives the window's undo manager to `Undo`, at an app's root.
private struct UndoHost: ViewModifier {
    @Environment(\.undoManager) private var undoManager

    func body(content: Content) -> some View {
        content
            .onAppear { Undo.shared.manager = undoManager }
            .onChange(of: undoManager) { _, manager in Undo.shared.manager = manager }
    }
}

extension View {
    func undoHost() -> some View { modifier(UndoHost()) }
}

#if os(iOS)
/// The phone's visible Undo: takes back the newest change, named in its label for VoiceOver.
struct UndoButton: View {
    var undo = Undo.shared

    var body: some View {
        Button { undo.undoNow() } label: { Image(systemName: "arrow.uturn.backward") }
            .accessibilityLabel(undo.next.map { "Undo \($0)" } ?? "Undo")
            .disabled(undo.next == nil)
    }
}
#endif
