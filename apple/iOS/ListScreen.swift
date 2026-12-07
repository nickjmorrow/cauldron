import PhotosUI
import SharedUI
import SwiftUI

struct ListScreen: View {
    var store: Store
    var planner: Planner
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showDone = false
    @State private var pane = ShoppingPane.list
    @State private var showRarely = false
    @State private var showSuggested = false
    @State private var editingStaples = false
    @State private var markingRarely = false            // the "Mark rarely" pass
    @State private var rarelyMarks: [Int: Bool] = [:]   // the pass's choices, by usual item id
    @State private var reasonsFor: Item?        // the item whose reasons are being picked
    @State private var grace = Grace()
    @State private var layout: Layout?          // where items sat when the list last settled: check-offs stay put till then
    @State private var focus: String?           // the one reason shown for now (long-press a chip); never saved
    @Environment(\.undoManager) private var undoManager
    @State private var showSettings = false
    @State private var photoFor: Item?          // the item a photo is being taken or chosen for
    @State private var choosingPhoto = false
    @State private var takingPhoto = false
    @State private var pickedPhoto: PhotosPickerItem?
    @State private var viewing: Item?           // the item whose photo is shown full screen

    var body: some View {
        NavigationStack {
            List {
                if pane == .usual { usualSections } else { listSections }
            }
            .listStyle(.insetGrouped)
            .listSurface()
            .rowsInList()
            .scrollDismissesKeyboard(.interactively)
            .overlay {
                if pane == .list && store.list.visibleGroups(focus: focus, keeping: layout).isEmpty && doneItems.isEmpty {
                    EmptyList(list: store.list, focus: focus, hint: "Add an item below.")
                }
            }
            // Pinned under the title: the switch, then on the usual week Add all and "Mark rarely" (or that pass's
            // Done), and any Undo, in view however far down the list is scrolled.
            .pinnedBar { pinnedTop }
            .animate(Motion.standard, value: planner.lastAdded)
            .animate(Motion.standard, value: planner.lastRarely)
            .animate(Motion.standard, value: markingRarely)
            .refreshable { await store.sync(); settle(); await planner.loadUsual() }
            .navigationTitle("Shopping")
            .toolbarBackground(Theme.bg, for: .navigationBar)
            .toolbar {
                if !store.list.keptIDs(layout).isEmpty {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Tidy up") { settle() }
                            .accessibilityHint("Moves the crossed-out items to Done")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("Settings")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: Space.s) {
                    status
                    AddBar(known: store.list.knownReasons) { name, aisle, reasons in store.add(name: name, aisle: aisle, reasons: reasons) }
                }
                .padding(.horizontal, Space.l).padding(.vertical, Space.s)
                .bottomBarSurface()
            }
            .sheet(isPresented: $showSettings) { SettingsSheet(store: store) }
            .sheet(isPresented: $editingStaples) {
                StaplesSheet(planner: planner).sharedTheme(.cauldron).themedSheet()
            }
            .sheet(item: $reasonsFor) { item in
                ReasonPicker(title: "\(item.name) is for", known: store.list.knownReasons, picked: item.reasons) { store.setReasons(item.id, $0) }
                    .themedSheet()
            }
            .photosPicker(isPresented: $choosingPhoto, selection: $pickedPhoto, matching: .images)
            .onChange(of: pickedPhoto) { _, picked in
                guard let picked, let item = photoFor else { return }
                pickedPhoto = nil
                Task {
                    if let data = try? await picked.loadTransferable(type: Data.self), let image = UIImage(data: data) { await upload(image, for: item) }
                }
            }
            .fullScreenCover(isPresented: $takingPhoto) {
                CameraView { image in
                    takingPhoto = false
                    if let image, let item = photoFor { Task { await upload(image, for: item) } }
                }
                .ignoresSafeArea()
            }
            .sheet(item: $viewing) { item in PhotoViewer(url: store.photoURL(item), title: item.name) }
        }
        .task { settle(); await store.sync(); await planner.loadUsual() }
        .onChange(of: store.list) { _, list in layout = list.following(layout) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { settle(); Task { await store.sync(); await planner.loadUsual() } } else { grace.applyAll() }
        }
    }

    private var doneItems: [Item] { store.list.doneSection(keeping: layout) }

    /// The list to buy: reason chips, the aisles, then Done.
    @ViewBuilder private var listSections: some View {
        if !store.list.chips.isEmpty || focus != nil {
            ReasonChips(chips: store.list.chips, focus: $focus) { reason in withAnimation(Motion.resolved(Motion.standard, reduceMotion: reduceMotion)) { store.toggleHidden(reason) } }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
        }
        ForEach(store.list.visibleGroups(focus: focus, keeping: layout)) { group in
            Section {
                ForEach(group.items) { item in row(item, inPlace: true) }
            } header: {
                HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                    SectionLabel(group.title)
                    if let holds = group.aisleHolds {
                        Text(holds).textRole(.fine).foregroundStyle(ThemeColor.faint).textCase(nil).lineLimit(1)
                    }
                }
            }
        }
        if !doneItems.isEmpty { doneSection }
    }

    /// Moves the crossed-out items to Done: the list takes its sorted shape again.
    private func settle() {
        grace.applyAll()
        withAnimation(Motion.resolved(Motion.settle, reduceMotion: reduceMotion)) { layout = Layout(store.list) }
    }

    private func upload(_ image: UIImage, for item: Item) async {
        guard let jpeg = image.shrunk(toFit: 1600).jpegData(compressionQuality: 0.75) else { return }
        await store.setPhoto(item.id, jpeg: jpeg)
    }

    /// `inPlace`: the row is in its aisle, even if it's been checked off (it keeps its tag, so nothing shifts).
    /// One line: the checkbox, the name with what it's for beside it, then its photo.
    private func startMarking() {
        rarelyMarks = [:]
        markingRarely = true
    }

    /// Sends the "Mark rarely" pass's choices (one Undo for them all) and leaves the pass.
    private func finishMarking() {
        let all = (planner.usual?.items ?? []) + (planner.usual?.notDue ?? [])
        let changes = all.compactMap { item in rarelyMarks[item.id].map { (item, $0) } }
        markingRarely = false
        rarelyMarks = [:]
        if !changes.isEmpty { Task { await planner.setRarely(changes) } }
    }

    private func row(_ stored: Item, inPlace: Bool = false) -> some View {
        let item = grace.shown(stored)
        let underDone = stored.done && !inPlace
        return ListRowFrame {
            Button { grace.toggleDone(stored, in: store, undo: undoManager) } label: {
                CheckBoxMark(isOn: item.done).frame(width: Target.minimum, height: Target.minimum).contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(item.done ? "Put \(item.name) back" : "Check off \(item.name)")
            nameButton(item, stored: stored)
            // One tap opens what the item is for. It stays (dimmed) while a check-off waits, so the row doesn't shift.
            if !underDone {
                Button { reasonsFor = stored } label: {
                    ReasonTag(reasons: item.reasons).frame(minHeight: Target.minimum).contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                .disabled(item.done)
                .opacity(item.done ? 0.35 : 1)
                .accessibilityLabel("What \(item.name) is for")
                .accessibilityValue(item.reasons.isEmpty ? "nothing yet" : item.reasons.joined(separator: ", "))
            }
            // The rest of the row checks the item off too, like the name.
            Button { grace.toggleDone(stored, in: store, undo: undoManager) } label: {
                Color.clear.frame(maxWidth: .infinity, minHeight: Target.minimum).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHidden(true)
            if let url = store.photoURL(item) {
                Button { viewing = item } label: { Thumbnail(url: url) }
                    .buttonStyle(.pressable)
                    .accessibilityLabel("Photo of \(item.name)")
            }
            // Added for an ingredient or a staple: its "Rarely runs out" switch, the same setting as in the usual week.
            if let rarely = stored.rarely, !underDone {
                RarelyToggle(name: item.name, isOn: rarely) {
                    Task { await planner.setRarely(item: stored.id, name: stored.name, !rarely); await store.sync() }
                }
            }
        }
        .listRowInsets(EdgeInsets(top: 0, leading: Space.xs, bottom: 0, trailing: Space.m))
        .listRowBackground(ThemeColor.card.view)
        .listRowSeparatorTint(Theme.line)
        .contextMenu {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { photoFor = item; takingPhoto = true } label: { Label("Take photo", systemImage: "camera") }
            }
            Button { photoFor = item; choosingPhoto = true } label: { Label("Choose photo", systemImage: "photo") }
            Button { Task { await store.findPhoto(item.id) } } label: { Label("Find product photo", systemImage: "magnifyingglass") }
            if item.photo?.isEmpty == false {
                Button(role: .destructive) { Task { await store.removePhoto(item.id) } } label: { Label("Remove photo", systemImage: "trash") }
            }
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) { ShoppingUndo.delete(stored, store: store, undo: undoManager) } label: { Label("Delete", systemImage: "trash") }
                .tint(ThemeColor.danger)
            Button { reasonsFor = stored } label: { Label("For", systemImage: "tag") }
                .tint(ThemeColor.info)
        }
    }

    /// The name and any quantity or note under it: tapping them checks the item off, like the checkbox.
    private func nameButton(_ item: Item, stored: Item) -> some View {
        Button { grace.toggleDone(stored, in: store, undo: undoManager) } label: {
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text(item.name)
                    .textRole(.callout)
                    .foregroundStyle(item.done ? ThemeColor.faint : ThemeColor.text)
                    .strikethrough(item.done, color: Theme.faint)
                let detail = [item.qty, item.note].filter { !$0.isEmpty }.joined(separator: " · ")
                if !detail.isEmpty { Text(detail).textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(1) }
                if item.isLooking { LookingNote() }
            }
            .padding(.vertical, Space.s)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .layoutPriority(1)
    }

    private var pinnedTop: some View {
        VStack(spacing: Space.s) {
            SegmentedPill("Shopping", selection: $pane, options: ShoppingPane.allCases) { $0.label }
                .disabled(markingRarely)
            if markingRarely {
                RarelyPassBar(changed: rarelyMarks.count) { finishMarking() } cancel: { markingRarely = false; rarelyMarks = [:] }
            } else if let change = planner.lastRarely {
                UndoToast("\(change.message) · Undo", systemImage: "arrow.uturn.backward") {
                    Task { await planner.undoRarely(); await store.sync() }
                } onDismiss: { planner.dismissRarely() }
                .enters(from: .top)
            } else if pane == .usual, let usual = planner.usual {
                if let added = planner.lastAdded, !added.isEmpty {
                    UndoToast("Added \(added.count) · Undo", systemImage: "arrow.uturn.backward") {
                        Task { await planner.undoAddAll(); await store.sync() }
                    } onDismiss: { planner.dismissAdded() }
                    .enters(from: .top)
                } else {
                    HStack(spacing: Space.s) {
                        AddAllUnticked(count: usual.left) { Task { await planner.addAllUnticked(); await store.sync() } }
                            .frame(maxWidth: .infinity)
                        // Marks several in one pass: each tap flips a row, Done sends them all. The symbol alone when
                        // the words don't fit beside Add all.
                        ViewThatFits(in: .horizontal) {
                            Button { startMarking() } label: { Label("Mark rarely", systemImage: "calendar.badge.clock") }
                                .buttonStyle(.secondary)
                                .fixedSize()
                            Button { startMarking() } label: { RarelySymbol(isOn: false) }
                                .buttonStyle(.icon)
                        }
                        .accessibilityLabel("Mark several as rarely runs out")
                        .accessibilityHint("Then tap each item that rarely runs out, and Done")
                    }
                }
            }
        }
        .padding(.horizontal, Space.l).padding(.bottom, Space.s)
    }

    /// The usual week: what the usual meals use in a week, by aisle, to check the fridge against before a trip. Tick
    /// what's at home; Add puts the rest on the list for its meals.
    @ViewBuilder private var usualSections: some View {
        if let usual = planner.usual, !usual.items.isEmpty || !usual.notDue.isEmpty || !(usual.suggested ?? []).isEmpty {
            Text("What your usual meals use in a week, then the staples you keep. Tick what's at home; Add puts the rest on the list. The calendar button marks an item that rarely runs out: it's checked only every 4 weeks.")
                .textRole(.footnote).foregroundStyle(ThemeColor.dim)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 0, leading: Space.xs, bottom: 0, trailing: Space.xs))
                .listRowSeparator(.hidden)
            ForEach(usual.groups) { group in
                Section {
                    ForEach(group.items) { item in
                        usualRow(item)
                    }
                } header: {
                    HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                        SectionLabel(group.title)
                        if !group.holds.isEmpty {
                            Text(group.holds).textRole(.fine).foregroundStyle(ThemeColor.faint).textCase(nil).lineLimit(1)
                        }
                    }
                }
            }
            if !usual.notDue.isEmpty {
                DisclosureSection("Rarely runs out", count: usual.notDue.count, isExpanded: $showRarely) {
                    ForEach(usual.notDue) { item in usualRow(item) }
                }
            }
            if let suggested = usual.suggested, !suggested.isEmpty {
                DisclosureSection("Suggested staples", count: suggested.count, isExpanded: $showSuggested) {
                    ForEach(suggested) { staple in
                        SuggestedStapleRow(staple: staple) {
                            Task { await planner.setStapleStatus(staple.id, "kept") }
                        } onDrop: {
                            Task { await planner.setStapleStatus(staple.id, "dropped") }
                        }
                        .listRowInsets(EdgeInsets(top: 0, leading: Space.m, bottom: 0, trailing: Space.m))
                        .listRowBackground(ThemeColor.card.view)
                    }
                    SettleSuggestions(count: suggested.count, planner: planner)
                        .listRowBackground(Color.clear)
                }
            }
            Button("Edit staples") { editingStaples = true }
                .buttonStyle(.secondary)
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
        } else {
            EmptyState("No usual week yet", systemImage: "cart", message: planner.error ?? "It fills in from the meals of your usual day.")
                .listRowBackground(Color.clear)
        }
    }

    private func usualRow(_ item: UsualItem) -> some View {
        UsualRow(item: item, marking: markingRarely, rarely: rarelyMarks[item.id]) { have in Task { await planner.setHave(item, have) } } onAdd: {
            Task { await planner.addToList(item); await store.sync() }
        } onRarely: { rarely in
            if markingRarely {
                // The pass only remembers the choice (rows stay put); Done sends it.
                rarelyMarks[item.id] = rarely == item.rarelyRunsOut ? nil : rarely
            } else {
                Task { await planner.setRarely(item, rarely) }
            }
        }
        .listRowInsets(EdgeInsets(top: 0, leading: Space.xs, bottom: 0, trailing: Space.m))
        .listRowBackground(ThemeColor.card.view)
    }

    private var doneSection: some View {
        Section {
            if showDone {
                ForEach(doneItems) { item in row(item) }
                Button("Clear done", role: .destructive) { store.clearDone() }
                    .textRole(.secondary)
                    .foregroundStyle(ThemeColor.danger)
                    .listRowBackground(ThemeColor.card.view)
            }
        } header: {
            CollapsibleSectionLabel("Done", count: doneItems.count, isExpanded: $showDone).textCase(nil)
        }
    }

    @ViewBuilder private var status: some View {
        if let error = store.error {
            Text(error).textRole(.footnote).foregroundStyle(ThemeColor.danger).frame(maxWidth: .infinity, alignment: .leading)
        }
        if !store.pending.isEmpty {
            Text(store.pending.count == 1 ? "1 change waiting" : "\(store.pending.count) changes waiting")
                .textRole(.footnote).foregroundStyle(ThemeColor.dim).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct Thumbnail: View {
    var url: URL

    var body: some View {
        AsyncImage(url: url) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            ThemeColor.raised.view
        }
        .frame(width: 38, height: 38)
        .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.small, style: .continuous).strokeBorder(ThemeColor.line, lineWidth: 1))
    }
}

private struct PhotoViewer: View {
    var url: URL?
    var title: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            AsyncImage(url: url) { image in
                image.resizable().scaledToFit()
            } placeholder: {
                ProgressView()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .screenSurface()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.fontWeight(.semibold).tint(ThemeColor.accent) } }
        }
    }
}

/// The system camera, for a photo of something on the list. Calls back with nil when cancelled.
private struct CameraView: UIViewControllerRepresentable {
    var done: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_: UIImagePickerController, context _: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }

        func imagePickerController(_: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            done(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_: UIImagePickerController) { done(nil) }
    }
}

private extension UIImage {
    /// A copy no larger than `side` points on its longer edge, so uploads stay small.
    func shrunk(toFit side: CGFloat) -> UIImage {
        let scale = min(1, side / max(size.width, size.height))
        guard scale < 1 else { return self }
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

/// Name, optional aisle and what it's for (the tag opens the reasons); Return or the plus button adds the item.
private struct AddBar: View {
    var known: [String]
    var add: (_ name: String, _ aisle: String, _ reasons: [String]) -> Void
    @State private var name = ""
    @State private var aisle = ""
    @State private var reasons: [String] = []
    @State private var picking = false
    @FocusState private var nameFocused: Bool

    var body: some View {
        HStack(spacing: Space.s) {
            TextField("Add item", text: $name)
                .focused($nameFocused)
                .submitLabel(.done)
                .onSubmit(submit)
                .fieldSurface()
            TextField("Aisle", text: $aisle)
                .multilineTextAlignment(.center)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .onSubmit(submit)
                .fieldSurface()
                .frame(width: 72)
            Button { picking = true } label: { Image(systemName: reasons.isEmpty ? "tag" : "tag.fill") }
                .buttonStyle(.icon(prominent: !reasons.isEmpty))
            .accessibilityLabel("What it's for")
            .accessibilityValue(reasons.joined(separator: ", "))
            .sheet(isPresented: $picking) {
                ReasonPicker(title: "It's for", known: known, picked: reasons) { reasons = $0 }
                    .themedSheet()
            }
            Button(action: submit) { Image(systemName: "plus").frame(minWidth: Target.minimum - 2 * Space.m) }
                .buttonStyle(.primary(compact: true))
            .accessibilityLabel("Add")
            .disabled(trimmed.isEmpty)
        }
        .foregroundStyle(ThemeColor.text)
        // A bar of four controls has no room to wrap: past this size its text would be cut off and the tag would
        // spill out of its button.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespaces) }

    private func submit() {
        guard !trimmed.isEmpty else { return }
        add(trimmed, aisle.trimmingCharacters(in: .whitespaces), reasons)
        name = ""; aisle = ""; reasons = []
        nameFocused = true
    }
}

private struct SettingsSheet: View {
    var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var url = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(Store.defaultServerURL.isEmpty ? "https://…" : Store.defaultServerURL, text: $url)
                        .keyboardType(.URL)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .listRowBackground(ThemeColor.card.view)
                } header: {
                    Text("Server address")
                } footer: {
                    Text("Leave empty to use the built-in address.")
                }
            }
            .listSurface()
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .sheetActions(onCancel: { dismiss() }) {
                store.serverOverride = url
                dismiss()
                Task { await store.sync() }
            }
            .onAppear { url = store.serverOverride }
        }
        .themedSheet(detents: [.medium])
    }
}

private extension View {
    /// A bar pinned under the navigation bar. iOS 26's safe-area bar keeps the large title and blurs the list under
    /// it; earlier systems get a plain inset on the page colour.
    @ViewBuilder func pinnedBar(@ViewBuilder _ bar: () -> some View) -> some View {
        if #available(iOS 26, *) {
            safeAreaBar(edge: .top, spacing: 0, content: bar)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { bar().background(Theme.bg) }
        }
    }
}
