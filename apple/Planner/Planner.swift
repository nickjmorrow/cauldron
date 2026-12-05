import Foundation
import Observation

/// One prep task of the week (GET /api/prep/week): make a batch, or move portions from the freezer to the fridge.
struct PrepTask: Codable, Identifiable, Hashable {
    var key: String
    var mealId: Int
    var name: String
    var kind: String
    var text: String
    var note: String
    var done: Bool
    var id: String { key }
    var isThaw: Bool { kind == "thaw" }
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
    var id: String { date }
    var left: Int { tasks.filter { !$0.done }.count }
    var thaw: [PrepTask] { tasks.filter(\.isThaw) }
    var make: [PrepTask] { tasks.filter { !$0.isThaw } }
}

/// The next two prep days from today. `week` is the first one's Sunday.
struct PrepWeek: Codable, Hashable {
    var week: String
    var today: String
    var days: [PrepDay]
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
    private(set) var supplements: [Supplement] = []
    private(set) var error: String?
    private(set) var loading = false
    @ObservationIgnored private let server: () -> URL?

    init(server: @escaping () -> URL?) {
        self.server = server
    }

    private var api: API? { server().map { API(base: $0) } }

    func loadWeek() async {
        guard let api else { error = "Set the server address in settings."; return }
        loading = true
        defer { loading = false }
        do {
            week = try JSONDecoder().decode(PrepWeek.self, from: await api.call(Write(method: "GET", path: "/api/prep/week")))
            error = nil
        } catch {
            self.error = "Can't reach the server, so this may be out of date."
        }
    }

    func tick(_ task: PrepTask, on day: PrepDay, _ done: Bool) async {
        guard let api else { return }
        setDone(task.key, on: day.date, done)
        let body = try? JSONSerialization.data(withJSONObject: ["week": day.week, "key": task.key, "done": done])
        do {
            week = try JSONDecoder().decode(PrepWeek.self, from: await api.call(Write(method: "PUT", path: "/api/prep/week", body: body)))
            error = nil
        } catch {
            setDone(task.key, on: day.date, !done)
            self.error = "Can't reach the server, so that tick wasn't saved."
        }
    }

    private func setDone(_ key: String, on date: String, _ done: Bool) {
        guard var current = week else { return }
        for d in current.days.indices where current.days[d].date == date {
            for t in current.days[d].tasks.indices where current.days[d].tasks[t].key == key { current.days[d].tasks[t].done = done }
        }
        week = current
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
            self.error = "Can't reach the server, so this may be out of date."
        }
    }

    /// Changes some fields of one supplement (PATCH /api/supplements/<id>), e.g. ["perDay": 2].
    func change(_ id: Int, _ fields: [String: Any], showing apply: (inout Supplement) -> Void) async {
        guard let api, let i = supplements.firstIndex(where: { $0.id == id }) else { return }
        let before = supplements[i]
        apply(&supplements[i])
        let body = try? JSONSerialization.data(withJSONObject: fields)
        do {
            let saved = try JSONDecoder().decode(Supplement.self, from: await api.call(Write(method: "PATCH", path: "/api/supplements/\(id)", body: body)))
            if let j = supplements.firstIndex(where: { $0.id == id }) { supplements[j] = saved }
            error = nil
        } catch {
            if let j = supplements.firstIndex(where: { $0.id == id }) { supplements[j] = before }
            self.error = (error as? Refused)?.message ?? "Can't reach the server, so that change wasn't saved."
        }
    }
}
