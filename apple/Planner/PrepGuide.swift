import Foundation

/// A kitchen tool as a prep step or meal names it; `owned` is false for one that's suggested, not owned yet.
struct ToolRef: Codable, Hashable, Identifiable {
    var id: Int
    var name: String
    var owned: Bool
}

/// The prep guide (GET /api/prep/guide). Every field past the names is optional so a newer server's answer still
/// loads in an older app and the other way round.
struct PrepGuide: Codable, Hashable {
    var slots: [GuideSlot]
    var components: [GuideComponent]
    var tools: [GuideTool]
    var missing: [String]?
    var notOwned: [String]?
}

/// A slot of the day ("Breakfast") and each meal that can fill it.
struct GuideSlot: Codable, Hashable, Identifiable {
    var name: String
    var meals: [GuideMeal]
    var id: String { name }
}

/// One meal of the day: what's made ahead for it and how much of it goes in, or how long it takes made on the day.
/// `status` is "ahead", "fresh" or "missing".
struct GuideMeal: Codable, Hashable, Identifiable {
    struct Ahead: Codable, Hashable, Identifiable {
        var componentId: Int
        var name: String
        var portion: String
        var serve: String?
        var id: Int { componentId }
    }

    struct Fresh: Codable, Hashable {
        var minutes: Int
        var note: String
    }

    var mealId: Int
    var name: String
    var part: String?
    var timesPerWeek: Double?
    var status: String?
    var ahead: [Ahead]?
    var fresh: Fresh?
    var tools: [ToolRef]?
    var id: Int { mealId }
}

/// One thing made ahead: how much a go makes, where it keeps, which prep day, the steps and the tools.
struct GuideComponent: Codable, Hashable, Identifiable {
    struct Use: Codable, Hashable, Identifiable {
        var mealId: Int
        var name: String
        var portion: String
        var id: Int { mealId }
    }

    var id: Int
    var name: String
    var kindTitle: String?
    var batch: String?
    var store: String?
    var when: String?
    var steps: [String]?
    var serve: String?
    var tools: [ToolRef]?
    var recipeId: Int?
    var recipeName: String?
    var meals: [Use]?
}

/// A kitchen tool: the product owned when it's known, whether it's owned, and what uses it.
struct GuideTool: Codable, Hashable, Identifiable {
    var id: Int
    var name: String
    var product: String?
    var owned: Bool
    var note: String?
    var usedBy: [String]?
}
