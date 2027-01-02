import SwiftUI
import WebKit

/// A server page in the window: the planner screens live here until they are rebuilt natively.
struct WebPage: NSViewRepresentable {
    var url: URL

    func makeCoordinator() -> Coordinator { Coordinator() }

    /// Inside the app the sidebar is the navigation, so the page's own top bar goes. The page's fade-in starts at
    /// opacity 0 and WebKit pauses animations in a window that isn't on screen, which left pages blank; pages show at once here.
    private static let appStyle = """
    header.topbar { display: none !important; }
    main { animation: none !important; }
    """

    /// ⌘← with the page focused: back, unless the cursor is somewhere that uses it.
    private static let backKey = """
    addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' || !e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return;
      if (e.target.isContentEditable || e.target.matches('input:not([type=checkbox]):not([type=radio]), textarea, select')) return;
      e.preventDefault();
      webkit.messageHandlers.back.postMessage(null);
    });
    """

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let css = Self.appStyle.replacingOccurrences(of: "\n", with: " ")
        let script = "const s = document.createElement('style'); s.textContent = `\(css)`; document.documentElement.appendChild(s);"
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.addUserScript(WKUserScript(source: Self.backKey, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(context.coordinator, name: "back")
        let view = WKWebView(frame: .zero, configuration: config)
        view.setValue(false, forKey: "drawsBackground")   // no white flash before the dark page paints
        view.allowsBackForwardNavigationGestures = true
        context.coordinator.view = view
        view.navigationDelegate = context.coordinator
        AppUpdate.shared.web = view
        context.coordinator.requested = url
        let resumed = context.coordinator.resumed(from: url)
        context.coordinator.arrive(at: url, resumed: resumed != nil)
        view.load(URLRequest(url: resumed ?? url))
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        // Load again only when the sidebar picks another page, not when the page navigates itself.
        guard context.coordinator.requested != url else { return }
        context.coordinator.requested = url
        context.coordinator.arrive(at: url, resumed: false)
        view.load(URLRequest(url: url))
    }

    static func dismantleNSView(_ view: WKWebView, coordinator _: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "back")
        if AppUpdate.shared.web === view { AppUpdate.shared.web = nil }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        weak var view: WKWebView?
        var requested: URL?
        private var observers: [NSObjectProtocol] = []
        /// The path of the sidebar's own page, after any redirect: back stops there, since the history also holds the
        /// places picked before.
        private var home: String?
        private var arriving = false
        /// After a restart onto a new build: the scroll to put back once the page it was on has loaded.
        private var scrollBack: Double?
        @MainActor private static var resumeTaken = false

        /// The page he was on before a restart onto a new build, if it's within this sidebar place; taken once.
        @MainActor func resumed(from url: URL) -> URL? {
            guard !Self.resumeTaken, let saved = Resume.atLaunch, let address = saved.webURL, let page = URL(string: address),
                  page.host == url.host, page.path.hasPrefix(url.path) else { return nil }
            Self.resumeTaken = true
            scrollBack = saved.webScrollY
            return page
        }

        func arrive(at url: URL, resumed: Bool) {
            home = url.path
            arriving = !resumed
        }

        @MainActor func back() {
            guard let view, let url = view.url, let requested, url.path != home else { return }
            if view.canGoBack { view.goBack() } else { view.load(URLRequest(url: requested)) }
        }

        func userContentController(_: WKUserContentController, didReceive _: WKScriptMessage) { back() }

        func webView(_ webView: WKWebView, didFinish _: WKNavigation!) {
            if arriving {
                arriving = false
                home = webView.url?.path
            }
            guard let y = scrollBack else { return }
            scrollBack = nil
            webView.evaluateJavaScript("window.scrollTo(0, \(y))")
        }

        override init() {
            super.init()
            observers = [
                NotificationCenter.default.addObserver(forName: .reload, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { _ = self?.view?.reload() }
                },
                NotificationCenter.default.addObserver(forName: .goBack, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.back() }
                },
            ]
        }
    }
}
