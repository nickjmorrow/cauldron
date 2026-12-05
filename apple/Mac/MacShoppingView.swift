import AppKit
import SharedUI
import SwiftUI
import UniformTypeIdentifiers

/// The shopping list on the Mac: the same list, queue and sync as the phone (Store), laid out for a window.
struct MacShoppingView: View {
    var store: Store
    @State private var showDone = false
    @State private var reasonsFor: Item?
    @State private var viewing: Item?
    @State private var grace = Grace()
    @State private var focus: String?           // the one reason shown for now (shift-click a chip); never saved
    @State private var hoveredID: Int?
    @State private var layout: Layout?          // where items sat when the list last settled: check-offs stay put till then
    @Environment(\.undoManager) private var undoManager
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var groups: [ItemGroup] { store.list.visibleGroups(focus: focus, keeping: layout) }
    private var doneItems: [Item] { store.list.doneSection(keeping: layout) }
    /// The checkbox's side; the hairlines between rows start where the names do.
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
                    ForEach(groups) { group in
                        HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                            SectionLabel(group.title)
                            if let holds = group.aisleHolds {
                                Text(holds).font(.callout).foregroundStyle(ThemeColor.dim.opacity(0.8)).lineLimit(1)
                            }
                        }
                            .padding(.top, Space.l).padding(.bottom, Space.s).padding(.horizontal, Space.xs)
                        card(group.items, inPlace: true)
                    }
                    if !doneItems.isEmpty { doneSection }
                }
                .padding(.horizontal, Space.l).padding(.bottom, Space.xl)
            }
            .overlay {
                if groups.isEmpty && doneItems.isEmpty {
                    EmptyList(list: store.list, focus: focus, hint: "Add an item above.")
                }
            }
        }
        .task { settle(); await store.sync() }
        .onChange(of: store.list) { _, list in layout = list.following(layout) }
        .onReceive(NotificationCenter.default.publisher(for: .reload)) { _ in Task { await store.sync(); settle() } }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            settle()
            Task { await store.sync() }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in grace.applyAll() }
        .toolbar {
            if !store.list.keptIDs(layout).isEmpty {
                Button("Tidy up") { settle() }.help("Move the crossed-out items to Done")
            }
            Button { Task { await store.sync(); settle() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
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

    /// Pinned above the list, so it's in reach however far down you are: adding an item, and the reasons shown this
    /// trip.
    private var topBar: some View {
        let open = groups.reduce(0) { $0 + $1.items.filter { !$0.done }.count }
        return VStack(alignment: .leading, spacing: Space.s) {
            MacAddBar(known: store.list.knownReasons) { name, aisle, reasons in store.add(name: name, aisle: aisle, reasons: reasons) }
            if !store.list.chips.isEmpty || focus != nil {
                ReasonChips(chips: store.list.chips, focus: $focus) { reason in withAnimation(Motion.resolved(Motion.standard, reduceMotion: reduceMotion)) { store.toggleHidden(reason) } }
            }
            HStack {
                Text(open == 1 ? "1 item this trip" : "\(open) items this trip").textRole(.caption).foregroundStyle(ThemeColor.dim)
                status
            }
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.m)
    }

    /// One group's rows on a rounded card, with hairlines between rows.
    private func card(_ items: [Item], inPlace: Bool = false) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                if index > 0 { Divider().overlay(ThemeColor.line).padding(.leading, Space.m + checkSize + Space.m) }
                row(item, inPlace: inPlace).padding(.horizontal, Space.m)
            }
        }
        .background(ThemeColor.card, in: RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).strokeBorder(ThemeColor.line, lineWidth: 1))
    }

    private var doneSection: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack {
                Button { withAnimation(Motion.resolved(Motion.standard, reduceMotion: reduceMotion)) { showDone.toggle() } } label: {
                    HStack(spacing: Space.s) {
                        Image(systemName: showDone ? "chevron.down" : "chevron.right").textRole(.caption)
                        SectionLabel("Done", count: doneItems.count)
                    }
                    .foregroundStyle(ThemeColor.dim)
                }
                .buttonStyle(.pressable)
                .accessibilityValue(showDone ? "shown" : "hidden")
                Spacer()
                if showDone { Button("Clear done", role: .destructive) { store.clearDone() }.foregroundStyle(ThemeColor.danger) }
            }
            .padding(.top, Space.l).padding(.horizontal, Space.xs)
            if showDone { card(doneItems) }
        }
    }

    /// `inPlace`: the row is in its aisle, even if it's been checked off (it keeps its tag button, so nothing shifts).
    private func row(_ stored: Item, inPlace: Bool = false) -> some View {
        let item = grace.shown(stored)
        return HStack(spacing: Space.m) {
            Button { grace.toggleDone(stored, in: store, undo: undoManager) } label: { CheckMark(done: item.done, size: checkSize) }
                .buttonStyle(.pressable)
                .accessibilityLabel(item.done ? "Put \(item.name) back" : "Check off \(item.name)")
            // One click opens what the item is for. It stays (dimmed) while a check-off waits, so the row doesn't shift.
            if !stored.done || inPlace {
                Button { reasonsFor = stored } label: {
                    Image(systemName: item.reasons.isEmpty ? "tag" : "tag.fill")
                        .foregroundStyle(item.reasons.isEmpty ? ThemeColor.dim : ThemeColor.accent)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                .disabled(item.done)
                .opacity(item.done ? 0.35 : 1)
                .padding(.horizontal, -Space.xs)
                .help("What it's for: click to change")
                .accessibilityLabel("What \(item.name) is for")
                .popover(isPresented: Binding(get: { reasonsFor?.id == stored.id }, set: { if !$0 { reasonsFor = nil } }), arrowEdge: .trailing) {
                    ReasonPicker(title: "\(stored.name) is for", known: store.list.knownReasons, picked: stored.reasons) { store.setReasons(stored.id, $0) }
                        .frame(width: 300, height: 380)
                        .sharedTheme(.cauldron)
                }
            }
            // One line across the row: name, amount and note, then (on the right) lookup, meal tag and photo.
            Text(item.name)
                .foregroundStyle(item.done ? ThemeColor.dim : ThemeColor.text)
                .strikethrough(item.done, color: Theme.muted)
                .lineLimit(1)
                .layoutPriority(2)
            let detail = [item.qty, item.note].filter { !$0.isEmpty }.joined(separator: " · ")
            if !detail.isEmpty {
                Text(detail).font(.callout).foregroundStyle(ThemeColor.dim).lineLimit(1).truncationMode(.tail).layoutPriority(1)
            }
            Spacer(minLength: Space.m)
            if item.isLooking { LookingNote() }
            if let meals = item.meals, !meals.isEmpty {
                Button { reasonsFor = stored } label: { ReasonTag(reasons: meals) }.buttonStyle(.pressable).disabled(stored.done)
            }
            if let url = store.photoURL(item) {
                Button { viewing = item } label: {
                    AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { ThemeColor.raised.view }
                        .frame(width: 26, height: 26)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
                }
                .buttonStyle(.pressable)
                .accessibilityLabel("Photo of \(item.name)")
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
        .padding(.vertical, Space.xs)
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
            TextField("Add item", text: $name).focused($nameFocused).onSubmit(submit)
            TextField("Aisle", text: $aisle).frame(width: 90).onSubmit(submit)
            Button { picking = true } label: {
                Label(reasons.isEmpty ? "For" : reasons.joined(separator: ", "), systemImage: reasons.isEmpty ? "tag" : "tag.fill").lineLimit(1)
            }
            .frame(maxWidth: 200)
            .help("What it's for: meals, an occasion, any reason")
            .popover(isPresented: $picking, arrowEdge: .bottom) {
                ReasonPicker(title: "It's for", known: known, picked: reasons) { reasons = $0 }.frame(width: 300, height: 380).sharedTheme(.cauldron)
            }
            Button("Add", action: submit).keyboardShortcut(.defaultAction).disabled(trimmed.isEmpty)
        }
        .textFieldStyle(.roundedBorder)
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespaces) }

    private func submit() {
        guard !trimmed.isEmpty else { return }
        add(trimmed, aisle.trimmingCharacters(in: .whitespaces), reasons)
        name = ""; aisle = ""; reasons = []
        nameFocused = true
    }
}
