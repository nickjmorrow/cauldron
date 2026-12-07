import Foundation
import os

/// A change to send to the server. Codable so unsent ones can wait in UserDefaults.
struct Write: Codable, Hashable {
    var method: String
    var path: String
    var body: Data?

    static func patch(_ id: Int, _ fields: [String: Any]) -> Write {
        Write(method: "PATCH", path: "/api/shopping/\(id)", body: try? JSONSerialization.data(withJSONObject: fields))
    }
    static func delete(_ id: Int) -> Write { Write(method: "DELETE", path: "/api/shopping/\(id)") }
    static func add(name: String, aisle: String, meals: [String]) -> Write {
        Write(method: "POST", path: "/api/shopping",
              body: try? JSONSerialization.data(withJSONObject: ["name": name, "aisle": aisle, "meals": meals]))
    }
    /// The reasons switched off for this trip ("" = items with no reason).
    static func setHidden(_ reasons: [String]) -> Write {
        Write(method: "PUT", path: "/api/shopping/hidden", body: try? JSONSerialization.data(withJSONObject: ["hidden": reasons]))
    }
    /// Puts a deleted item back (as a new item with the same details), for undo.
    static func restore(_ item: Item) -> Write {
        let fields: [String: Any] = ["name": item.name, "qty": item.qty, "aisle": item.aisle, "note": item.note,
                                     "meals": item.meals ?? []]
        return Write(method: "POST", path: "/api/shopping", body: try? JSONSerialization.data(withJSONObject: fields))
    }
    static let clearDone = Write(method: "POST", path: "/api/shopping/clear")
}

/// The server answered, but refused the request (4xx/5xx). Retrying the same request won't help.
struct Refused: Error {
    var status: Int
    var message: String
}

/// What to tell him when a call fails. The server's own refusal says why; an answer this app can't read means the app
/// is older than the server (a field it needs was renamed or removed), which no retry fixes, so it says to update the
/// app; only a real network failure is "can't reach the server".
enum Failure {
    static let outdated = "This copy of Cauldron is older than the server and can't read its answer: install the latest build."

    static func message(_ error: Error, unreachable: String) -> String {
        if let refused = error as? Refused { return refused.message }
        if error is DecodingError { return outdated }
        return unreachable
    }
}

struct API {
    var base: URL

    func list() async throws -> ShoppingList {
        let data = try await call(Write(method: "GET", path: "/api/shopping"))
        return try JSONDecoder().decode(ShoppingList.self, from: data)
    }

    func photoURL(_ item: Item) -> URL? {
        guard let token = item.photo, !token.isEmpty, var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        parts.path = "/api/shopping/\(item.id)/photo"
        parts.queryItems = [URLQueryItem(name: "v", value: token)]
        return parts.url
    }

    /// Photos are sent straight away rather than queued: a big upload waiting in UserDefaults isn't worth it.
    func putPhoto(_ id: Int, jpeg: Data) async throws {
        try await call(Write(method: "PUT", path: "/api/shopping/\(id)/photo", body: jpeg), contentType: "image/jpeg", timeout: 60)
    }

    /// Asks the server to find the product's picture on the web and make it the item's photo (a web search, so it can take a minute).
    func findPhoto(_ id: Int) async throws {
        try await call(Write(method: "POST", path: "/api/shopping/\(id)/photo/find"), timeout: 150)
    }

    func deletePhoto(_ id: Int) async throws {
        try await call(Write(method: "DELETE", path: "/api/shopping/\(id)/photo"))
    }

    @discardableResult
    func call(_ write: Write, contentType: String = "application/json", timeout: TimeInterval = 8) async throws -> Data {
        guard let url = URL(string: write.path, relativeTo: base) else { throw URLError(.badURL) }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = write.method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let body = write.body {
            request.httpBody = body
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        InFlight.begin()
        defer { InFlight.end() }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? JSONDecoder().decode([String: String].self, from: data))?["error"] ?? "HTTP \(status)"
            throw Refused(status: status, message: message)
        }
        return data
    }
}

/// How many requests to the server are out right now: the Mac app doesn't restart onto a new build while one is.
enum InFlight {
    private static let count = OSAllocatedUnfairLock(initialState: 0)
    static var any: Bool { count.withLock { $0 > 0 } }
    static func begin() { count.withLock { $0 += 1 } }
    static func end() { count.withLock { $0 -= 1 } }
}
