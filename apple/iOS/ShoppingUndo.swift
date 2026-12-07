import SwiftUI

/// A tap on a checkbox shows at once but only takes effect after a short wait, so a slip can be tapped back
/// before the row moves. Until then the change lives here, not in the store.
@MainActor @Observable
final class Grace {
    enum Mark: Equatable { case done(Bool) }

    private(set) var marks: [Int: Mark] = [:]
    @ObservationIgnored private var waiting: [Int: (apply: () -> Void, timer: Task<Void, Never>)] = [:]

    /// The item as its row should show it: with its waiting change, if any.
    func shown(_ item: Item) -> Item {
        var item = item
        switch marks[item.id] {
        case .done(let done): item.done = done
        case nil: break
        }
        return item
    }

    func toggleDone(_ item: Item, in store: Store, undo: UndoManager?) {
        toggle(item.id, .done(!item.done)) { ShoppingUndo.setDone(item, !item.done, store: store, undo: undo) }
    }

    /// Applies every waiting change now (the app is going to the background or quitting).
    func applyAll() {
        for id in Array(waiting.keys) { apply(id) }
    }

    private func toggle(_ id: Int, _ mark: Mark, apply change: @escaping () -> Void) {
        // A second tap on the same control takes the waiting change back.
        if marks[id] == mark {
            waiting.removeValue(forKey: id)?.timer.cancel()
            marks[id] = nil
            return
        }
        apply(id) // a change to the other control was waiting: it goes through first
        marks[id] = mark
        let timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(graceSeconds))
            guard !Task.isCancelled else { return }
            self?.apply(id)
        }
        waiting[id] = (change, timer)
    }

    private func apply(_ id: Int) {
        guard let entry = waiting.removeValue(forKey: id) else { return }
        entry.timer.cancel()
        withAnimation { marks[id] = nil; entry.apply() }
    }
}

/// The shopping list's names for its changes in Edit ▸ Undo. Each change is undone on the server (Undo.swift), queued
/// with the list's other changes, so it works offline too and a deleted item comes back as itself.
@MainActor
enum ShoppingUndo {
    static func setDone(_ item: Item, _ done: Bool, store: Store, undo _: UndoManager? = nil) {
        Undo.shared.offer(store.setDone(item.id, done), done ? "Check Off \(item.name)" : "Uncheck \(item.name)") { store.submit($0) }
    }

    static func delete(_ item: Item, store: Store, undo _: UndoManager? = nil) {
        Undo.shared.offer(store.delete(item.id), "Delete \(item.name)") { store.submit($0) }
    }

    static func add(name: String, aisle: String, reasons: [String], store: Store) {
        Undo.shared.offer(store.add(name: name, aisle: aisle, reasons: reasons), "Add \(name)") { store.submit($0) }
    }

    static func setReasons(_ item: Item, _ reasons: [String], store: Store) {
        Undo.shared.offer(store.setReasons(item.id, reasons), "Change \(item.name)") { store.submit($0) }
    }

    static func clearDone(store: Store) {
        Undo.shared.offer(store.clearDone(), "Clear Done") { store.submit($0) }
    }
}
