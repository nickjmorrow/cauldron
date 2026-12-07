import AppKit
import Observation
import WebKit

/// A new build waiting beside the running app. scripts/build-mac.sh never replaces a running Cauldron: it stages the
/// new copy as `.Cauldron.app.staged` next to it (copied to a `.part` first, then renamed, so a half-copied build is
/// never seen). The app notices within a few seconds and moves onto it by itself:
/// - in the background (another app in front), it restarts at once, behind the app in front, back where it was;
/// - in front and in use, a small "Update ready" button restarts it in one click, and it restarts by itself once
///   nothing has been touched for a while;
/// - never while a change is unsaved or a request is out (`isBusy`), and never while a sheet is open or text is typed.
/// It also swaps in on quit and at the next launch, before any window opens. No helper process is left running.
@MainActor @Observable final class AppUpdate {
    static let shared = AppUpdate(app: Bundle.main.bundleURL)

    /// Whether a complete new build is staged beside this copy.
    private(set) var ready = false
    /// He clicked "Update ready" while something was still being saved: it restarts as soon as that's done.
    private(set) var waitingToRestart = false

    /// Unsaved changes or requests out (the shopping list's queue, a check-off still in its grace, an API call);
    /// set by the app at launch.
    @ObservationIgnored var isBusy: () -> Bool = { false }
    /// Views that hold something not yet saved (a check-off in its grace period), by name.
    @ObservationIgnored var holds: Set<String> = []
    /// What to bring back after the restart: kept current by the views.
    @ObservationIgnored let now = Resume()
    /// The planner web page on screen, if any: its address and scroll are kept, and a form being edited holds the restart.
    @ObservationIgnored weak var web: WKWebView?

    let app: URL
    @ObservationIgnored private var timer: Timer?
    @ObservationIgnored private var restartAfterQuit: Bool?   // nil: just quit; otherwise reopen, in front or not
    @ObservationIgnored private var checking = false
    private static let checkEvery: TimeInterval = 3
    /// How long nothing anywhere has been touched before a restart in front of him counts as unnoticed.
    static let idleSeconds: Double = 90

    init(app: URL) {
        self.app = app
    }

    // MARK: Files

    /// Where build-mac.sh stages a new build of this copy.
    nonisolated static func staged(for app: URL) -> URL {
        app.deletingLastPathComponent().appendingPathComponent(".\(app.lastPathComponent).staged")
    }

    /// A staged bundle counts only once it is whole (the script renames it into place last).
    nonisolated static func isComplete(_ bundle: URL) -> Bool {
        let fm = FileManager.default
        let exe = Bundle.main.executableURL?.lastPathComponent ?? "Cauldron"
        return fm.fileExists(atPath: bundle.appendingPathComponent("Contents/Info.plist").path)
            && fm.isExecutableFile(atPath: bundle.appendingPathComponent("Contents/MacOS/\(exe)").path)
    }

    /// Puts the staged build in this copy's place. Returns whether it did; on a failure the old copy stays.
    @discardableResult
    nonisolated static func swapIn(_ app: URL) -> Bool {
        let staged = staged(for: app)
        guard isComplete(staged) else { return false }
        let fm = FileManager.default
        let old = app.deletingLastPathComponent().appendingPathComponent(".\(app.lastPathComponent).old")
        try? fm.removeItem(at: old)
        do {
            try fm.moveItem(at: app, to: old)
        } catch {
            return false
        }
        do {
            try fm.moveItem(at: staged, to: app)
        } catch {
            try? fm.moveItem(at: old, to: app)
            return false
        }
        try? fm.removeItem(at: old)
        return true
    }

    /// At launch, before any window: a staged build replaces this copy and starts in its place. Returns whether it
    /// did, in which case this process should end at once.
    nonisolated static func takeStagedAtLaunch() -> Bool {
        let app = Bundle.main.bundleURL
        // Another copy of this same app is running: its bundle isn't moved from under it; that copy swaps on quit.
        guard !otherCopyRunning(app), swapIn(app) else { return false }
        relaunch(app, inFront: true)
        return true
    }

    nonisolated static func otherCopyRunning(_ app: URL) -> Bool {
        let me = getpid()
        return NSWorkspace.shared.runningApplications.contains {
            $0.processIdentifier != me && $0.bundleURL?.resolvingSymlinksInPath().path == app.resolvingSymlinksInPath().path
        }
    }

    /// Opens a fresh copy of the app at `app` once this one has gone. `inFront: false` opens it without taking focus.
    nonisolated static func relaunch(_ app: URL, inFront: Bool) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        // Waits for this process to end (so two copies never run at once), then opens the new copy.
        let open = inFront ? "/usr/bin/open -n \"$2\"" : "/usr/bin/open -n -g \"$2\""
        p.arguments = ["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; exec \(open)", "sh", String(getpid()), app.path]
        try? p.run()
    }

    // MARK: Watching

    /// Watches for a staged build, and swaps one in when the app quits.
    func start() {
        guard timer == nil else { return }
        tick()
        timer = Timer.scheduledTimer(withTimeInterval: Self.checkEvery, repeats: true) { _ in
            MainActor.assumeIsolated { AppUpdate.shared.tick() }
        }
        NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification, object: nil, queue: nil) { [app] _ in
            // Only now, as it quits: the running copy is never moved while it can still go on running.
            let reopen = MainActor.assumeIsolated { AppUpdate.shared.restartAfterQuit }
            if Self.swapIn(app), let inFront = reopen { Self.relaunch(app, inFront: inFront) }
        }
    }

    private func tick() {
        let now = Self.isComplete(Self.staged(for: app))
        if now != ready { ready = now }
        guard ready, !checking else { return }
        checking = true
        Task {
            defer { checking = false }
            let inFront = NSApp.isActive
            // In the background it goes at once; in front, when he clicked the button or has stopped for a while.
            guard !inFront || waitingToRestart || Self.systemIdle() >= Self.idleSeconds, await isQuiet() else { return }
            await restart(inFront: inFront)
        }
    }

    /// "Update ready": restarts now, or as soon as what's being saved is saved.
    func restartNow() {
        waitingToRestart = true
        tick()
    }

    /// Nothing would be lost by quitting now.
    func isQuiet() async -> Bool {
        if isBusy() || !holds.isEmpty || InFlight.any { return false }
        if NSApp.modalWindow != nil || NSApp.windows.contains(where: { $0.attachedSheet != nil || ($0.isSheet && $0.isVisible) }) {
            return false
        }
        // Typing in a field (the field editor holds text).
        for window in NSApp.windows where window.isVisible {
            if let editor = window.firstResponder as? NSTextView, editor.isFieldEditor, !editor.string.isEmpty { return false }
        }
        if let web, await Self.webIsEditing(web) { return false }
        return true
    }

    /// A planner page with a form changed from what it loaded with, or with typing in a focused field.
    private static func webIsEditing(_ web: WKWebView) async -> Bool {
        let script = """
        (() => {
          const changed = [...document.querySelectorAll('input, textarea, select')].some(e =>
            e.type === 'checkbox' || e.type === 'radio' ? e.checked !== e.defaultChecked
            : e.tagName === 'SELECT' ? [...e.options].some(o => o.selected !== o.defaultSelected)
            : e.value !== e.defaultValue);
          const a = document.activeElement;
          const typing = a && (a.isContentEditable || ((a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.value !== ''));
          return changed || !!typing;
        })()
        """
        // A page that can't answer (still loading, an error) counts as editing: the restart waits for the next check.
        return (try? await web.evaluateJavaScript(script) as? Bool) ?? true
    }

    /// Seconds since anything on the Mac (keys, mouse, trackpad) was last touched.
    private static func systemIdle() -> Double {
        guard let anyInput = CGEventType(rawValue: ~0) else { return 0 }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput)
    }

    private func restart(inFront: Bool) async {
        if let web {
            now.webURL = web.url?.absoluteString
            now.webScrollY = (try? await web.evaluateJavaScript("window.scrollY") as? Double) ?? 0
        }
        now.save()
        restartAfterQuit = inFront
        NSApp.terminate(nil)
    }
}

/// Where he was when the app restarted onto a new build: the window, the sidebar place, the Shopping view and how
/// far it was scrolled, the planner page and its scroll. Saved just before the restart and taken back once, at the
/// next launch, if that launch comes within a couple of minutes.
final class Resume: Codable {
    var frame: String?
    var place: String?
    var pane: String?
    var shoppingScrollY: Double = 0
    var showDone = false
    var showRarely = false
    var showSuggested = false
    var webURL: String?
    var webScrollY: Double = 0
    var at = Date()

    private static let key = "resumeAfterUpdate"

    func save() {
        at = .now
        UserDefaults.standard.set(try? JSONEncoder().encode(self), forKey: Self.key)
    }

    @MainActor private static var shoppingTaken = false

    /// The saved state for the Shopping view, the first time it appears after the restart only.
    @MainActor static func takeShopping() -> Resume? {
        guard !shoppingTaken else { return nil }
        shoppingTaken = true
        return atLaunch
    }

    /// The saved state, once: reading it forgets it.
    static let atLaunch: Resume? = {
        let defaults = UserDefaults.standard
        defer { defaults.removeObject(forKey: key) }
        guard let data = defaults.data(forKey: key), let saved = try? JSONDecoder().decode(Resume.self, from: data),
              Date.now.timeIntervalSince(saved.at) < 120 else { return nil }
        return saved
    }()
}
