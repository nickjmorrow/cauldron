import AppKit
import SharedUI
import SwiftUI
import UniformTypeIdentifiers

/// The shopping list on the Mac: the same list, queue and sync as the phone (Store), laid out for a window.
struct MacShoppingView: View {
    var store: Store
    var planner: Planner
    @State private var showDone = false
    @State private var pane = ShoppingPane.list
    @State private var showRarely = false
    @State private var showSuggested = false
    @State private var editingStaples = false
    @State private var reasonsFor: Item?
    @State private var viewing: Item?
    @State private var grace = Grace()
    @State private var focus: String?           // the one reason shown for now (shift-click a chip); never saved
    @State private var hoveredID: Int?
    @State private var layout: Layout?          // where items sat when the list last settled: check-offs stay put till then
    @State private var scroll = ScrollPosition(edge: .top)
    @State private var scrollBack: Double?      // after a restart onto a new build: how far down to put the list back
    @Environment(\.undoManager) private var undoManager
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var groups: [ItemGroup] { store.list.visibleGroups(focus: focus, keeping: layout) }
    private var doneItems: [Item] { store.list.doneSection(keeping: layout) }
    /// The checkbox's side.
    private let checkSize: CGFloat = 20

    /// Moves the crossed-out items to Done: the list takes its sorted shape again.
    private func settle() {
        grace.applyAll()
        withAnimation(Motion.resolved(Motion.settle, reduceMotion: reduceMotion)) { layout = Layout(store.list) }
    }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            Divider()
            ScrollView {
                // Plain headings that scroll with the list (a List pins them under the title bar).
                LazyVStack(alignment: .leading, spacing: 0) {
                    if pane == .usual { usualSections } else { listSections }
                }
                .padding(.horizontal, Space.l).padding(.bottom, Space.xl)
            }
            .scrollPosition($scroll)
            .onScrollGeometryChange(for: [CGFloat].self) { [$0.contentOffset.y, $0.contentSize.height - $0.containerSize.height] } action: { _, now in
                AppUpdate.shared.now.shoppingScrollY = now[0]
                // Put back once the list is long enough to reach it (the usual week loads from the server).
                if let y = scrollBack, now[1] >= y { scrollBack = nil; scroll.scrollTo(y: y) }
            }
            .overlay {
                if pane == .list && groups.isEmpty && doneItems.isEmpty {
                    EmptyList(list: store.list, focus: focus, hint: "Add an item above.")
                }
            }
        }
        .task { settle(); await store.sync(); await planner.loadUsual() }
        .onChange(of: store.list) { _, list in layout = list.following(layout) }
        .onReceive(NotificationCenter.default.publisher(for: .reload)) { _ in Task { await store.sync(); settle(); await planner.loadUsual() } }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            settle()
            Task { await store.sync(); await planner.loadUsual() }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in grace.applyAll() }
        .onAppear(perform: resume)
        // For the restart onto a new build: what to bring back, and a check-off in its grace holds the restart.
        .onChange(of: pane, initial: true) { _, p in AppUpdate.shared.now.pane = p == .usual ? "usual" : "list" }
        .onChange(of: [showDone, showRarely, showSuggested], initial: true) { _, open in
            let now = AppUpdate.shared.now
            (now.showDone, now.showRarely, now.showSuggested) = (open[0], open[1], open[2])
        }
        .onChange(of: grace.marks.isEmpty, initial: true) { _, empty in
            if empty { AppUpdate.shared.holds.remove("grace") } else { AppUpdate.shared.holds.insert("grace") }
        }
        .toolbar {
            if !store.list.keptIDs(layout).isEmpty {
                Button("Tidy up") { settle() }.help("Move the crossed-out items to Done")
            }
            Button { Task { await store.sync(); settle(); await planner.loadUsual() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
        }
        .sheet(item: $viewing) { item in
            VStack {
                AsyncImage(url: store.photoURL(item)) { $0.resizable().scaledToFit() } placeholder: { ProgressView() }
                    .frame(minWidth: 480, minHeight: 480)
                Button("Done") { viewing = nil }.keyboardShortcut(.defaultAction)
            }
            .padding(Space.l)
            .sharedTheme(.cauldron)
        }
    }

    /// After a restart onto a new build: the view, the folds and the scroll it had (once).
    private func resume() {
        guard let saved = Resume.takeShopping() else { return }
        pane = saved.pane == "usual" ? .usual : .list
        (showDone, showRarely, showSuggested) = (saved.showDone, saved.showRarely, saved.showSuggested)
        if saved.shoppingScrollY > 0 { scrollBack = saved.shoppingScrollY }
    }

    /// Pinned above the list, so it's in reach however far down you are: adding an item, and the reasons shown this
    /// trip.
    private var topBar: some View {
        let open = groups.reduce(0) { $0 + $1.items.filter { !$0.done }.count }
        return VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.m) {
                SegmentedPill("Shopping", selection: $pane, options: ShoppingPane.allCases) { $0.label }
                // On the usual week, Add all (or Undo, once it's done) sits beside the switch, in view however far
                // down the week is scrolled.
                if let change = planner.lastRarely {
                    UndoToast("\(change.message) · Undo", systemImage: "arrow.uturn.backward") {
                        Task { await planner.undoRarely(); await store.sync() }
                    } onDismiss: { planner.dismissRarely() }
                } else if pane == .usual, let usual = planner.usual {
                    if let added = planner.lastAdded, !added.isEmpty {
                        UndoToast("Added \(added.count) · Undo", systemImage: "arrow.uturn.backward") {
                            Task { await planner.undoAddAll(); await store.sync() }
                        } onDismiss: { planner.dismissAdded() }
                    } else {
                        AddAllUnticked(count: usual.left) { Task { await planner.addAllUnticked(); await store.sync() } }
                            .fixedSize()
                    }
                }
            }
            .animate(Motion.standard, value: planner.lastAdded)
            .animate(Motion.standard, value: planner.lastRarely)
            MacAddBar(known: store.list.knownReasons) { name, aisle, reasons in store.add(name: name, aisle: aisle, reasons: reasons) }
            if pane == .list && (!store.list.chips.isEmpty || focus != nil) {
                ReasonChips(chips: store.list.chips, focus: $focus) { reason in withAnimation(Motion.resolved(Motion.standard, reduceMotion: reduceMotion)) { store.toggleHidden(reason) } }
                    // This pane already pads its content, so the bar adds no gutter of its own.
                    .filterBarGutter(0)
            }
            HStack {
                Text(open == 1 ? "1 item this trip" : "\(open) items this trip").textRole(.caption).foregroundStyle(ThemeColor.dim)
                status
            }
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.m)
    }

    /// The list to buy: the aisles, then Done.
    @ViewBuilder private var listSections: some View {
        ForEach(groups) { group in
            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                SectionLabel(group.title)
                if let holds = group.aisleHolds {
                    Text(holds).textRole(.fine).foregroundStyle(ThemeColor.faint).lineLimit(1)
                }
            }
            .padding(.top, Space.l).padding(.bottom, Space.s).padding(.horizontal, Space.xs)
            card(group.items, inPlace: true)
        }
        if !doneItems.isEmpty { doneSection }
    }

    /// One group's rows on a rounded card, with hairlines between rows.
    private func card(_ items: [Item], inPlace: Bool = false) -> some View {
        RowGroup {
            ForEach(items) { item in row(item, inPlace: inPlace) }
        }
    }

    /// The usual week: what the usual meals use in a week, by aisle, to check the fridge against before a trip. Tick
    /// what's at home; Add puts the rest on the list for its meals.
    @ViewBuilder private var usualSections: some View {
        if let usual = planner.usual, !usual.items.isEmpty || !usual.notDue.isEmpty || !(usual.suggested ?? []).isEmpty {
            Text("What your usual meals use in a week, then the staples you keep. Tick what's at home; Add puts the rest on the list. “Rarely runs out” on a row marks an item you don't need every week: it's checked only every 4 weeks.")
                .textRole(.footnote).foregroundStyle(ThemeColor.dim)
                .padding(.top, Space.m).padding(.horizontal, Space.xs)
            ForEach(usual.groups) { group in
                HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                    SectionLabel(group.title)
                    if !group.holds.isEmpty {
                        Text(group.holds).textRole(.fine).foregroundStyle(ThemeColor.faint).lineLimit(1)
                    }
                }
                .padding(.top, Space.l).padding(.bottom, Space.s).padding(.horizontal, Space.xs)
                RowGroup {
                    ForEach(group.items) { item in usualRow(item) }
                }
            }
            if !usual.notDue.isEmpty {
                CollapsibleSectionLabel("Rarely runs out", count: usual.notDue.count, isExpanded: $showRarely)
                    .padding(.top, Space.l).padding(.horizontal, Space.xs)
                if showRarely {
                    RowGroup {
                        ForEach(usual.notDue) { item in usualRow(item) }
                    }
                }
            }
            if let suggested = usual.suggested, !suggested.isEmpty {
                CollapsibleSectionLabel("Suggested staples", count: suggested.count, isExpanded: $showSuggested)
                    .padding(.top, Space.l).padding(.horizontal, Space.xs)
                if showSuggested {
                    RowGroup {
                        ForEach(suggested) { staple in
                            SuggestedStapleRow(staple: staple) {
                                Task { await planner.setStapleStatus(staple.id, "kept") }
                            } onDrop: {
                                Task { await planner.setStapleStatus(staple.id, "dropped") }
                            }
                        }
                    }
                    SettleSuggestions(count: suggested.count, planner: planner)
                        .padding(.top, Space.s).padding(.horizontal, Space.xs)
                }
            }
            Button("Edit staples") { editingStaples = true }
                .buttonStyle(.secondary)
                .padding(.top, Space.l).padding(.horizontal, Space.xs)
                .sheet(isPresented: $editingStaples) {
                    StaplesSheet(planner: planner).sharedTheme(.cauldron)
                }
        } else {
            EmptyState("No usual week yet", systemImage: "cart", message: planner.error ?? "It fills in from the meals of your usual day.")
                .padding(.top, Space.xl)
        }
    }

    private func usualRow(_ item: UsualItem) -> some View {
        UsualRow(item: item) { have in Task { await planner.setHave(item, have) } } onAdd: {
            Task { await planner.addToList(item); await store.sync() }
        } onRarely: { rarely in
            Task { await planner.setRarely(item, rarely) }
        }
    }

    /// "Done 12", folded; open, the checked-off items and a way to clear them.
    private var doneSection: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            CollapsibleSectionLabel("Done", count: doneItems.count, isExpanded: $showDone)
                .padding(.top, Space.s).padding(.horizontal, Space.xs)
            if showDone {
                card(doneItems)
                Button("Clear done", role: .destructive) { store.clearDone() }.foregroundStyle(ThemeColor.danger)
                    .padding(.horizontal, Space.xs)
            }
        }
    }

    /// `inPlace`: the row is in its aisle, even if it's been checked off (it keeps its tag button, so nothing shifts).
    private func row(_ stored: Item, inPlace: Bool = false) -> some View {
        let item = grace.shown(stored)
        return ListRowFrame {
            Button { grace.toggleDone(stored, in: store, undo: undoManager) } label: { CheckBoxMark(isOn: item.done).checkBoxStyle(.cauldronTick(size: checkSize)) }
                .buttonStyle(.pressable)
                .accessibilityLabel(item.done ? "Put \(item.name) back" : "Check off \(item.name)")
            // One line across the row: the name with what it's for beside it, amount and note, then lookup and photo.
            Text(item.name)
                .foregroundStyle(item.done ? ThemeColor.faint : ThemeColor.text)
                .strikethrough(item.done, color: Theme.faint)
                .lineLimit(1)
                .layoutPriority(2)
            // One click opens what the item is for. It stays (dimmed) while a check-off waits, so the row doesn't shift.
            if !stored.done || inPlace {
                Button { reasonsFor = stored } label: { ReasonTag(reasons: item.reasons) }
                    .buttonStyle(.pressable)
                    .disabled(item.done)
                    .opacity(item.done ? 0.35 : 1)
                    .help("What it's for: click to change")
                    .accessibilityLabel("What \(item.name) is for")
                    .accessibilityValue(item.reasons.isEmpty ? "nothing yet" : item.reasons.joined(separator: ", "))
                    .popover(isPresented: Binding(get: { reasonsFor?.id == stored.id }, set: { if !$0 { reasonsFor = nil } }), arrowEdge: .trailing) {
                        ReasonPicker(title: "\(stored.name) is for", known: store.list.knownReasons, picked: stored.reasons) { store.setReasons(stored.id, $0) }
                            .frame(width: 300, height: 380)
                            .sharedTheme(.cauldron)
                            .checkBoxStyle(.cauldronTick())
                    }
            }
            let detail = [item.qty, item.note].filter { !$0.isEmpty }.joined(separator: " · ")
            if !detail.isEmpty {
                Text(detail).textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(1).truncationMode(.tail).layoutPriority(1)
            }
            Spacer(minLength: Space.m)
            if item.isLooking { LookingNote() }
            if let url = store.photoURL(item) {
                Button { viewing = item } label: {
                    AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { ThemeColor.raised.view }
                        .frame(width: 26, height: 26)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: Radius.small, style: .continuous).strokeBorder(ThemeColor.line, lineWidth: 1))
                }
                .buttonStyle(.pressable)
                .accessibilityLabel("Photo of \(item.name)")
            }
            // Added for an ingredient or a staple: its "Rarely runs out" switch, the same setting as in the usual week.
            if let rarely = stored.rarely, !stored.done || inPlace {
                RarelyToggle(name: item.name, isOn: rarely, compact: true) {
                    Task { await planner.setRarely(item: stored.id, name: stored.name, !rarely); await store.sync() }
                }
            }
            // Shows only under the pointer; it keeps its place when hidden, so the row doesn't shift.
            Button { ShoppingUndo.delete(stored, store: store, undo: undoManager) } label: {
                Image(systemName: "trash").foregroundStyle(ThemeColor.dim).frame(width: 28, height: 28).contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .opacity(hoveredID == stored.id ? 1 : 0)
            .padding(.horizontal, -Space.xs)
            .help("Delete (⌘Z puts it back)")
            .accessibilityLabel("Delete \(item.name)")
        }
        .onHover { inside in
            if inside { hoveredID = stored.id } else if hoveredID == stored.id { hoveredID = nil }
        }
        // The whole row takes the right-click, not only its text and icons.
        .contentShape(Rectangle())
        .contextMenu {
            Button("What it's for…") { reasonsFor = stored }
            Button("Choose photo…") { choosePhoto(for: item) }
            Button("Find product photo") { Task { await store.findPhoto(item.id) } }
            if item.photo?.isEmpty == false {
                Button("Remove photo") { Task { await store.removePhoto(item.id) } }
            }
            Divider()
            Button("Delete", role: .destructive) { ShoppingUndo.delete(stored, store: store, undo: undoManager) }
        }
    }

    @ViewBuilder private var status: some View {
        if let error = store.error {
            Text(error).textRole(.caption).foregroundStyle(ThemeColor.danger)
        }
        if !store.pending.isEmpty {
            Text(store.pending.count == 1 ? "1 change waiting" : "\(store.pending.count) changes waiting")
                .textRole(.caption).foregroundStyle(ThemeColor.dim)
        }
    }

    private func choosePhoto(for item: Item) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        guard panel.runModal() == .OK, let url = panel.url, let image = NSImage(contentsOf: url),
              let jpeg = image.jpeg(fitting: 1600) else { return }
        Task { await store.setPhoto(item.id, jpeg: jpeg) }
    }
}

private extension NSImage {
    /// JPEG no larger than `side` pixels on its longer edge, so uploads stay small (as on the phone).
    func jpeg(fitting side: CGFloat) -> Data? {
        guard let cg = cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let scale = min(1, side / CGFloat(max(cg.width, cg.height)))
        let w = Int(CGFloat(cg.width) * scale), h = Int(CGFloat(cg.height) * scale)
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4,
                                         hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        NSGraphicsContext.current?.cgContext.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        NSGraphicsContext.restoreGraphicsState()
        return rep.representation(using: .jpeg, properties: [.compressionFactor: 0.75])
    }
}

/// Name, optional aisle and what it's for; Return adds the item.
private struct MacAddBar: View {
    var known: [String]
    var add: (_ name: String, _ aisle: String, _ reasons: [String]) -> Void
    @State private var name = ""
    @State private var aisle = ""
    @State private var reasons: [String] = []
    @State private var picking = false
    @FocusState private var nameFocused: Bool

    var body: some View {
        HStack(spacing: Space.s) {
            TextField("Add item", text: $name).focused($nameFocused).onSubmit(submit).fieldSurface()
            TextField("Aisle", text: $aisle).onSubmit(submit).fieldSurface().frame(width: 90)
            Button { picking = true } label: {
                Label(reasons.isEmpty ? "For" : reasons.joined(separator: ", "), systemImage: reasons.isEmpty ? "tag" : "tag.fill").lineLimit(1)
            }
            .help("What it's for: meals, an occasion, any reason")
            .popover(isPresented: $picking, arrowEdge: .bottom) {
                ReasonPicker(title: "It's for", known: known, picked: reasons) { reasons = $0 }.frame(width: 300, height: 380).sharedTheme(.cauldron).checkBoxStyle(.cauldronTick())
            }
            Button("Add", action: submit).keyboardShortcut(.defaultAction).disabled(trimmed.isEmpty)
                .buttonStyle(.primary(compact: true))
        }
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespaces) }

    private func submit() {
        guard !trimmed.isEmpty else { return }
        add(trimmed, aisle.trimmingCharacters(in: .whitespaces), reasons)
        name = ""; aisle = ""; reasons = []
        nameFocused = true
    }
}
