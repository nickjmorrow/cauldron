import AppKit
import WebKit

extension Notification.Name {
    /// Back one screen: the native stacks and the web page each listen.
    static let goBack = Notification.Name("CauldronBack")
}

/// ⌘← goes back one screen, as ⌘[ in the View menu does. A menu item has one shortcut, so this one is watched for.
/// It's left alone while he types: a text field keeps it to move the cursor, and a web page decides for itself
/// (WebPage's script), as only the page knows what's focused in it.
@MainActor
enum BackKey {
    private static var monitor: Any?
    private static let leftArrow: UInt16 = 123

    static func watch() {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            let modifiers = event.modifierFlags.intersection([.command, .shift, .option, .control])
            guard event.keyCode == leftArrow, modifiers == .command else { return event }
            let keeps = MainActor.assumeIsolated { keepsIt(event.window?.firstResponder) }
            if keeps { return event }
            NotificationCenter.default.post(name: .goBack, object: nil)
            return nil
        }
    }

    private static func keepsIt(_ responder: NSResponder?) -> Bool {
        if responder is NSText { return true }
        return sequence(first: responder as? NSView, next: { $0?.superview }).prefix { $0 != nil }.contains { $0 is WKWebView }
    }
}
