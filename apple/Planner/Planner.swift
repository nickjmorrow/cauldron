import Foundation
import Observation

/// One prep task of the week (GET /api/prep/week): make a batch, or move portions from the freezer to the fridge.
/// `group` is what it is in a meal (meat, vegetable, starch, sauce, other); `text` says what to do with amounts,
/// `forText` which meals it's for and how much the week eats, `note` anything else, `warning` what doesn't add up.
/// The newer fields are optional so a week saved by an older server still loads.
struct PrepTask: Codable, Identifiable, Hashable {
    var key: String
    var name: String
    var kind: String
    var text: String
    var note: String
    var done: Bool
    var group: String?
    var forText: String?
    /// The meals it's used in, for the row: "Wraps, Tacos and 2 more". Nil from an older server.
    var usedIn: String?
    var warning: String?
    var containers: Int?
    var container: String?
    /// The row's line: what to do and how much ("Make 6 servings · 3 jars · freeze 4").
    var short: String?
    /// The meal whose recipe says how it's made; nil when none does and `text` is the how-to.
    var recipeId: Int?
    var recipeName: String?
    var amounts: [String]?
    /// On a row of the standing list: the tasks one tick records (none: nothing to tick), how long a fixed batch
    /// lasts, and what ticking records when that isn't the row's amount.
    var keys: [String]?
    var batchLine: String?
    var tickLine: String?
    /// The written how-to: steps in order, how it goes into a meal on the day, and the kitchen tools it uses.
    var steps: [String]?
    var serve: String?
    var tools: [ToolRef]?
    var id: String { key }
    var canTick: Bool { keys?.isEmpty == false }
    var isThaw: Bool { kind == "thaw" }
    /// "2 jars", or nil when it isn't portioned.
    var portions: String? {
        guard let containers, containers > 0, !isThaw else { return nil }
        let noun = container ?? "container"
        return "\(containers) \(noun)\(containers == 1 ? "" : "s")"
    }
}

/// A kind of thing made ahead ("Meats", "Sauces") and its tasks.
struct PrepGroup: Codable, Identifiable, Hashable {
    var kind: String
    var title: String
    var tasks: [PrepTask]
    var id: String { kind }
}

/// A prep day: Sunday covers Sunday to Tuesday, Wednesday the rest of the week. `week` is the Sunday its ticks are
/// saved under; `when` is "Today", "Tomorrow" or empty.
struct PrepDay: Codable, Identifiable, Hashable {
    var week: String
    var date: String
    var label: String
    var when: String
    var covers: String
    var tasks: [PrepTask]
    var groups: [PrepGroup]?
    var id: String { date }
}

/// Each thing made ahead once, with how much to have prepped at a time. `week` is the Sunday its ticks are saved
/// under; `other` is what no usual week eats.
struct PrepStanding: Codable, Hashable {
    var week: String
    var groups: [PrepGroup]
    var other: [PrepTask]
    var rows: [PrepTask] { groups.flatMap(\.tasks) }
    var left: Int { rows.filter { $0.canTick && !$0.done }.count }
}

/// One ingredient of the usual week (GET /api/shopping/usual): how much the typical meals use a week, which meals,
/// whether it's ticked as at home this week and whether it's already on the list. `checkEvery`: weeks between checks
/// (more than 1: it rarely runs out); `nextCheck`: for one not due this week, the Sunday it's due again. Both are
/// optional, as an older server sends neither.
struct UsualItem: Codable, Identifiable, Hashable {
    struct MealRef: Codable, Hashable { var id: Int; var name: String }
    var ingredientId: Int
    var name: String
    var amount: String
    var meals: [MealRef]
    var have: Bool
    var onList: Bool
    var checkEvery: Int?
    var nextCheck: String?
    /// Set for a staple (kept in the house, not from a meal): its ingredientId is 0, it has no meals, and `amount` is what to buy.
    var stapleId: Int?
    var id: Int { stapleId.map { -$0 } ?? ingredientId }
    var forMeals: String { meals.map(\.name).joined(separator: ", ") }
    var rarelyRunsOut: Bool { (checkEvery ?? 1) > 1 }
    /// "Dec 27", from `nextCheck`.
    var nextCheckText: String? {
        guard let nextCheck, let date = UsualItem.sunday.date(from: nextCheck) else { return nil }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }

    private static let sunday: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
}

/// What a "Have the other N" ticked, so it can be taken back.
struct Ticked: Codable, Equatable {
    var ingredientIds: [Int]
    var stapleIds: [Int]
    var count: Int { ingredientIds.count + stapleIds.count }
}

/// The last answer given to every open row of the weekly check at once, while it can be taken back.
enum BulkAnswer: Equatable {
    case need([Int], key: String?)
    case have(Ticked, week: String, key: String?)
    /// A choice of the Reset menu: how many it changed and what happened to them ("open again").
    case reset(Int, done: String, key: String?)

    /// What the server recorded it under, to undo it (Undo.swift).
    var key: String? {
        switch self {
        case let .need(_, key), let .have(_, _, key), let .reset(_, _, key): key
        }
    }

    /// "Put 5 on the list", "Ticked 9 as at home".
    var message: String {
        switch self {
        case let .need(ids, _): "Added \(ids.count) to To buy"
        case let .have(t, _, _): "Ticked \(t.count) as at home"
        case let .reset(n, done, _): "Reset: \(n) \(done)"
        }
    }
}

/// A "Rarely runs out" change that can still be taken back: a usual-week row's or a To buy item's.
struct RarelyChange: Equatable {
    enum Target: Equatable { case usual(UsualItem), item(Int) }
    var name: String
    /// The new setting.
    var rarely: Bool
    var target: Target
    /// What the server recorded it under, to undo it (Undo.swift).
    var key: String?

    /// "Olive oil: rarely runs out", "Olive oil: every week".
    var message: String { rarely ? "\(name): rarely runs out" : "\(name): every week" }
}

struct UsualGroup: Codable, Identifiable, Hashable {
    var title: String
    var holds: String
    var items: [UsualItem]
    var id: String { title }
}

/// The usual week: `week` is the Sunday the at-home ticks are saved under. `rarely`: what rarely runs out and isn't
/// due this week (ticking or adding one brings it back); nil from an older server.
struct UsualWeek: Codable, Hashable {
    var week: String
    var groups: [UsualGroup]
    var rarely: [UsualItem]?
    /// Staples suggested to him, awaiting a yes or no; nil from an older server.
    var suggested: [Staple]?
    var items: [UsualItem] { groups.flatMap(\.items) }
    var left: Int { items.filter { !$0.have && !$0.onList }.count }
    /// The weekly check's rows still to answer, by group (groups with none left drop out).
    var openGroups: [UsualGroup] {
        groups.compactMap { g in
            let open = g.items.filter { !$0.have && !$0.onList }
            return open.isEmpty ? nil : UsualGroup(title: g.title, holds: g.holds, items: open)
        }
    }

    /// The rows answered this week: at home, or on the list.
    var checked: [UsualItem] { items.filter { $0.have || $0.onList } }
    var onListCount: Int { items.filter(\.onList).count }
    var atHomeCount: Int { checked.count - onListCount }
    var notDue: [UsualItem] { rarely ?? [] }
}

/// The next two prep days from today. `week` is the first one's Sunday.
/// What the Shopping screen shows: the list to buy, or the usual week (what the usual meals use in a week, to check
/// the fridge against). A switch at the top of Shopping on iPhone and Mac.
enum ShoppingPane: Hashable, CaseIterable {
    case list, usual

    var label: String {
        switch self {
        case .list: "To buy"
        case .usual: "Weekly check"
        }
    }
}

struct PrepWeek: Codable, Hashable {
    var week: String
    var today: String
    /// The day's meals, each of which can be turned off. Nil from an older server.
    var slots: [String]?
    var days: [PrepDay]
    /// What's made ahead but has no task on these prep days, one row each (never ticked). Nil from an older server.
    var unscheduled: [PrepTask]?
    /// The one list the screen shows. Nil from an older server.
    var standing: PrepStanding?
}

/// A supplement (GET /api/supplements), without what it adds to a day.
struct Supplement: Codable, Identifiable, Hashable {
    var id: Int
    var name: String
    var product: String
    var amount: String
    var perDay: Int
    var time: String
    var withFood: Bool
    var note: String
    var status: String
    var reason: String

    /// "Twice a day", "3 times a day".
    var often: String {
        switch perDay {
        case 1: "Once a day"
        case 2: "Twice a day"
        default: "\(perDay) times a day"
        }
    }
}

/// The times and statuses the server knows (lib/supplements.ts), in the order the day goes.
enum SupplementChoices {
    static let times = [("breakfast", "Breakfast"), ("dinner", "Dinner"), ("bedtime", "Bedtime")]
    static let statuses = [("taking", "Taking"), ("sometimes", "Sometimes"), ("stopped", "Stopped"), ("suggested", "Suggested")]
    static let maxPerDay = 12
    static func label(_ value: String, in list: [(String, String)]) -> String { list.first { $0.0 == value }?.1 ?? value.capitalized }
}

/// The planner's data on the phone and the Mac: the week's prep and the supplements. Read from the server when a
/// screen shows; a change is shown at once and sent straight away, and put back if the server refuses it or can't be reached.
@MainActor @Observable
final class Planner {
    private(set) var week: PrepWeek?
    /// The meals turned off on Prep, remembered on this device.
    private(set) var skippedMeals = UserDefaults.standard.stringArray(forKey: Planner.skippedKey) ?? [] {
        didSet { UserDefaults.standard.set(skippedMeals, forKey: Planner.skippedKey) }
    }
    private static let skippedKey = "prepSkippedMeals"
    private(set) var supplements: [Supplement] = []
    private(set) var usual: UsualWeek?
    /// Every staple he keeps or is offered (GET /api/staples), for the staples editor.
    var staples: [Staple] = []
    /// The last "Need the other N" or "Have the other N" in the weekly check, while it can still be taken back.
    private(set) var lastBulk: BulkAnswer? { didSet { if lastBulk != nil { lastRarely = nil } } }
    /// The last "Rarely runs out" change, while it can still be taken back.
    private(set) var lastRarely: RarelyChange? { didSet { if lastRarely != nil { lastBulk = nil } } }
    private(set) var error: String?
    private(set) var loading = false
    @ObservationIgnored private let server: () -> URL?

    init(server: @escaping () -> URL?) {
        self.server = server
    }

    private var api: API? { server().map { API(base: $0) } }

    /// Turns a meal off or back on, then reads the week again: the server leaves the meals turned off out of it.
    func toggle(meal: String) async {
        if skippedMeals.contains(meal) { skippedMeals.removeAll { $0 == meal } } else { skippedMeals.append(meal) }
        await loadWeek()
    }

    private var weekPath: String { skipping("/api/prep/week") }

    /// The path with the meals turned off on the end of it.
    private func skipping(_ path: String) -> String {
        var parts = URLComponents()
        parts.path = path
        if !skippedMeals.isEmpty { parts.queryItems = skippedMeals.map { URLQueryItem(name: "skip", value: $0) } }
        // The server reads a bare + as a space.
        return (parts.string ?? parts.path).replacing("+", with: "%2B")
    }

    func loadWeek() async {
        guard let api else { error = "Set the server address in settings."; return }
        loading = true
        defer { loading = false }
        let path = weekPath
        do {
            let answer = try JSONDecoder().decode(PrepWeek.self, from: await api.call(Write(method: "GET", path: path)))
            // Another meal was toggled while this one was on its way: that read's answer is the one to show.
            guard path == weekPath else { return }
            week = answer
            error = nil
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so this may be out of date.")
        }
    }

    func tick(_ task: PrepTask, _ done: Bool) async {
        guard let api, let weekOf = week?.standing?.week, let keys = task.keys, !keys.isEmpty else { return }
        setDone(task.id, done)
        let body = try? JSONSerialization.data(withJSONObject: ["week": weekOf, "keys": keys, "done": done])
        let write = Write(method: "PUT", path: weekPath, body: body).undoable()
        do {
            week = try JSONDecoder().decode(PrepWeek.self, from: await api.call(write))
            error = nil
            offer(write, done ? "Tick \(task.name)" : "Untick \(task.name)")
        } catch {
            setDone(task.id, !done)
            self.error = Failure.message(error, unreachable: "Can't reach the server, so that tick wasn't saved.")
        }
    }

    /// A meal's recipe, for a prep step to show how it's made.
    /// The prep guide: every meal of the day with what's made ahead for it or how long it takes on the day, how each
    /// thing is made, and the kitchen tools (GET /api/prep/guide).
    func guide() async throws -> PrepGuide {
        guard let api else { throw URLError(.badURL) }
        return try JSONDecoder().decode(PrepGuide.self, from: await api.call(Write(method: "GET", path: skipping("/api/prep/guide"))))
    }

    func recipe(_ id: Int) async throws -> Recipe {
        guard let api else { throw URLError(.badURL) }
        return try JSONDecoder().decode(Recipe.self, from: await api.call(Write(method: "GET", path: "/api/recipes/\(id)")))
    }

    private func setDone(_ id: String, _ done: Bool) {
        guard var groups = week?.standing?.groups else { return }
        for g in groups.indices {
            for t in groups[g].tasks.indices where groups[g].tasks[t].id == id {
                groups[g].tasks[t].done = done
            }
        }
        week?.standing?.groups = groups
    }

    func loadUsual() async {
        guard let api else { return }
        do {
            usual = try JSONDecoder().decode(UsualWeek.self, from: await api.call(Write(method: "GET", path: "/api/shopping/usual")))
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so the usual week may be out of date.")
        }
    }

    /// Ticks an ingredient as at home this week, or takes the tick back; shown at once, put back if not saved.
    func setHave(_ item: UsualItem, _ have: Bool) async {
        guard let api, let week = usual?.week else { return }
        setUsual(item.id) { $0.have = have }
        let fields: [String: Any] = item.stapleId.map { ["week": week, "stapleId": $0, "have": have] } ?? ["week": week, "ingredientId": item.ingredientId, "have": have]
        let write = Write(method: "PUT", path: "/api/shopping/usual", body: try? JSONSerialization.data(withJSONObject: fields)).undoable()
        do {
            usual = try JSONDecoder().decode(UsualWeek.self, from: await api.call(write))
            offer(write, have ? "Have \(item.name)" : "Not At Home: \(item.name)")
        } catch {
            setUsual(item.id) { $0.have = !have }
            self.error = Failure.message(error, unreachable: "Can't reach the server, so that tick wasn't saved.")
        }
    }

    /// Puts every unticked item due this week on the list in one go (one server call, all or none). Its ids are kept
    /// in `lastBulk` so it can be taken back.
    func addAllUnticked() async {
        guard let api, let week = usual?.week else { return }
        struct Answer: Decodable { var added: [Int]; var usual: UsualWeek }
        let write = Write(method: "POST", path: "/api/shopping/usual", body: try? JSONSerialization.data(withJSONObject: ["action": "addAll", "week": week])).undoable()
        do {
            let answer = try JSONDecoder().decode(Answer.self, from: await api.call(write))
            usual = answer.usual
            lastBulk = .need(answer.added, key: write.undo)
            offer(write, "Need the Other \(answer.added.count)")
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so nothing was added.")
        }
    }

    /// One choice of the weekly check's Reset menu (ResetChoice in UsualWeek.swift); To buy is never touched.
    func reset(_ choice: ResetChoice) async {
        guard let api, let week = usual?.week else { return }
        struct Counts: Decodable { var have: Int; var rarelyNow: Int; var unmarked: Int }
        struct Answer: Decodable { var reset: Counts; var usual: UsualWeek }
        let write = Write(method: "POST", path: "/api/shopping/usual", body: try? JSONSerialization.data(withJSONObject: ["action": "reset", "week": week, "what": choice.rawValue])).undoable()
        do {
            let answer = try JSONDecoder().decode(Answer.self, from: await api.call(write))
            usual = answer.usual
            lastBulk = .reset(answer.reset.have + answer.reset.rarelyNow + answer.reset.unmarked, done: choice.done, key: write.undo)
            offer(write, choice.undoName)
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so nothing was reset.")
        }
    }

    /// Takes back the last "Need the other N" (items already checked off stay) or "Have the other N".
    func undoBulk() {
        guard let key = lastBulk?.key else { return }
        lastBulk = nil
        Undo.shared.undo(key, send: perform)
    }

    func dismissBulk() { lastBulk = nil }

    /// Sends one change to the staples (Staples.swift says which), then reloads them and the usual week. False if refused.
    @discardableResult
    func sendStaples(_ write: Write?, failing: String, undoAs name: String? = nil) async -> Bool {
        guard let api else { return false }
        let write = name == nil ? write : write?.undoable()
        do {
            if let write {
                _ = try await api.call(write)
                if let name { offer(write, name) }
            }
            struct Answer: Decodable { var staples: [Staple] }
            staples = try JSONDecoder().decode(Answer.self, from: await api.call(Write(method: "GET", path: "/api/staples"))).staples
            error = nil
        } catch {
            self.error = Failure.message(error, unreachable: failing)
            return false
        }
        await loadUsual()
        return true
    }

    /// Marks an ingredient or staple as rarely running out (checked every 4 weeks; it moves into the "Rarely runs out"
    /// fold at once) or back to every week, and keeps the change so it can be taken back.
    func setRarely(_ item: UsualItem, _ rarely: Bool) async {
        if let key = await sendRarely(item, rarely) { lastRarely = RarelyChange(name: item.name, rarely: rarely, target: .usual(item), key: key) }
    }

    /// Marks what a shopping-list item was added for (its ingredient or staple) from the To buy list.
    func setRarely(item id: Int, name: String, _ rarely: Bool) async {
        guard let api else { return }
        let write = Write(method: "PUT", path: "/api/shopping/\(id)/rarely", body: try? JSONSerialization.data(withJSONObject: ["rarely": rarely])).undoable()
        do {
            _ = try await api.call(write)
            offer(write, rarely ? "Rarely Runs Out: \(name)" : "Every Week: \(name)")
            lastRarely = RarelyChange(name: name, rarely: rarely, target: .item(id), key: write.undo)
            await loadUsual()
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so that wasn't saved.")
        }
    }

    /// Takes the last "Rarely runs out" change back.
    func undoRarely() {
        guard let key = lastRarely?.key else { return }
        lastRarely = nil
        Undo.shared.undo(key, send: perform)
    }

    func dismissRarely() { lastRarely = nil }

    /// The change's undo key once saved; nil if it wasn't.
    private func sendRarely(_ item: UsualItem, _ rarely: Bool) async -> String? {
        guard let api else { return nil }
        let weeks = rarely ? 4 : 1
        let fields: [String: Any] = item.stapleId.map { ["stapleId": $0, "checkEvery": weeks] } ?? ["ingredientId": item.ingredientId, "checkEvery": weeks]
        let write = Write(method: "PUT", path: "/api/shopping/usual", body: try? JSONSerialization.data(withJSONObject: fields)).undoable()
        do {
            usual = try JSONDecoder().decode(UsualWeek.self, from: await api.call(write))
            offer(write, rarely ? "Rarely Runs Out: \(item.name)" : "Every Week: \(item.name)")
            return write.undo
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so that wasn't saved.")
            return nil
        }
    }

    private func setUsual(_ id: Int, _ change: (inout UsualItem) -> Void) {
        guard var current = usual else { return }
        for g in current.groups.indices {
            for i in current.groups[g].items.indices where current.groups[g].items[i].id == id { change(&current.groups[g].items[i]) }
        }
        if var rarely = current.rarely {
            for i in rarely.indices where rarely[i].id == id { change(&rarely[i]) }
            current.rarely = rarely
        }
        usual = current
    }

    // MARK: Undo

    /// Offers a planner change that reached the server to ⌘Z (Undo.swift).
    private func offer(_ write: Write, _ name: String) {
        Undo.shared.offer(write.undo, name, send: perform)
    }

    /// Sends an undo or redo of a planner change straight away, then reloads what is showing. A refusal (it was
    /// changed since) is shown like any other.
    func perform(_ write: Write) {
        Task {
            guard let api else { return }
            var failed: String?
            do { _ = try await api.call(write) } catch { failed = Failure.message(error, unreachable: "Can't reach the server, so that wasn't undone.") }
            if week != nil { await loadWeek() }
            if usual != nil { await loadUsual() }
            if !supplements.isEmpty { await loadSupplements() }
            if !staples.isEmpty { await loadStaples() }
            if let failed { error = failed }
        }
    }

    func loadSupplements() async {
        guard let api else { error = "Set the server address in settings."; return }
        loading = true
        defer { loading = false }
        struct Answer: Decodable { var supplements: [Supplement] }
        do {
            supplements = try JSONDecoder().decode(Answer.self, from: await api.call(Write(method: "GET", path: "/api/supplements"))).supplements
            error = nil
        } catch {
            self.error = Failure.message(error, unreachable: "Can't reach the server, so this may be out of date.")
        }
    }

    /// Changes some fields of one supplement (PATCH /api/supplements/<id>), e.g. ["perDay": 2].
    func change(_ id: Int, _ fields: [String: Any], showing apply: (inout Supplement) -> Void) async {
        guard let api, let i = supplements.firstIndex(where: { $0.id == id }) else { return }
        let before = supplements[i]
        apply(&supplements[i])
        let write = Write(method: "PATCH", path: "/api/supplements/\(id)", body: try? JSONSerialization.data(withJSONObject: fields)).undoable()
        do {
            let saved = try JSONDecoder().decode(Supplement.self, from: await api.call(write))
            offer(write, "Change \(before.name)")
            if let j = supplements.firstIndex(where: { $0.id == id }) { supplements[j] = saved }
            error = nil
        } catch {
            if let j = supplements.firstIndex(where: { $0.id == id }) { supplements[j] = before }
            self.error = Failure.message(error, unreachable: "Can't reach the server, so that change wasn't saved.")
        }
    }
}
