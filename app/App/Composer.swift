import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct Composer: View {
    var id: String
    @Environment(Library.self) private var library
    @Environment(Navigator.self) private var nav
    @State private var handle = EditorHandle()
    private let starting: Bool
    @State private var picked: [PhotosPickerItem] = []
    @State private var pickPhotos = false
    @State private var importFiles = false
    @State private var camera = false
    @State private var describing: DraftPhoto?
    @State private var naming: DraftClip?
    @State private var recording = false
    @State private var linking = false
    @State private var looking = false
    @State private var looks: [String: Look] = [:]
    @State private var adding = 0
    @State private var hot = false
    @State private var link = ""
    @FocusState private var titling: Bool

    init(id: String, starting: Bool) { self.id = id; self.starting = starting }

    // One fixed blank, because this page is still drawn for a moment after its draft is gone.
    private static let gone = Draft()
    private var draft: Draft { library.draft(id) ?? Self.gone }
    private var ready: Bool { !draft.isEmpty && adding == 0 }
    private func bind<T>(_ key: WritableKeyPath<Draft, T>) -> Binding<T> {
        Binding(get: { draft[keyPath: key] }, set: { v in library.change(id) { $0[keyPath: key] = v } })
    }

    var body: some View {
        GeometryReader { g in
            let roomy = g.size.width >= 760
            HStack(spacing: 0) {
                page(roomy, g.size.width - (roomy ? 331 : 0))
                if roomy {
                    Rectangle().fill(Theme.line).frame(width: 1).ignoresSafeArea()
                    side.frame(width: 330)
                }
            }
        }
        .background(Theme.bg)
        .toolbar { tools }
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .photosPicker(isPresented: $pickPhotos, selection: $picked, maxSelectionCount: 20, selectionBehavior: .ordered, matching: .any(of: [.images, .videos]))
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            add(items.map { i in
                i.supportedContentTypes.contains { $0.conforms(to: .movie) } ? .clip { try await i.loadTransferable(type: BorrowedFile.self)?.url } : .data { try await i.loadTransferable(type: Data.self) }
            })
        }
        .fileImporter(isPresented: $importFiles, allowedContentTypes: [.image, .movie, .audio], allowsMultipleSelection: true) { r in
            if case .success(let urls) = r { add(urls.map(PhotoSource.file)) }
        }
        .dropDestination(for: Dropped.self) { items, _ in
            add(items.map { d in switch d { case .photo(let data): .data { data }; case .clip(let u): .clip { u } } })
            return !items.isEmpty
        } isTargeted: { hot = $0 }
        #if os(iOS)
        .fullScreenCover(isPresented: $camera) { Camera { add([$0]) }.ignoresSafeArea() }
        #endif
        .sheet(item: $describing) { p in Describe(draft: id, photo: p) }
        .sheet(item: $naming) { c in DescribeClip(draft: id, clip: c) }
        .sheet(isPresented: $recording) { RecorderView { add([$0]) } }
        .sheet(isPresented: $looking) { LookSheet(draft: draft, looks: looks) }
        .alert("Add a Link", isPresented: $linking) {
            TextField("https://", text: $link).autocorrectionDisabled()
            Button("Add") { insertLink() }
            Button("Cancel", role: .cancel) {}
        }
        .task(id: draft) {
            #if DEBUG
            if Demo.isOn { looks = Demo.screen == "blank" ? [:] : Demo.looks; looking = Demo.screen == "preview"; recording = Demo.screen == "record"; return }
            #endif
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled, let l = await library.looks(draft), !Task.isCancelled else { return }
            looks = l
        }
        .onAppear {
            library.resume(id)
        }
        // Going to the background saves the last words at once.
        .onDisappear { if nav.open != .draft(id) { library.close(id) } }
    }

    private func page(_ roomy: Bool, _ width: CGFloat) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                TextField("Title", text: bind(\.title), prompt: Text("Title (Optional)").foregroundStyle(Theme.faint), axis: .vertical)
                    .font(.head(roomy ? 28 : 24)).tracking(-0.4).foregroundStyle(Theme.ink).textFieldStyle(.plain)
                    .focused($titling).submitLabel(.next)
                    .onChange(of: draft.title) { _, t in
                        if t.contains("\n") { library.change(id) { $0.title = t.replacingOccurrences(of: "\n", with: "") }; handle.focus() }
                    }
                editor.padding(.top, 14)
                if !draft.photos.isEmpty || !draft.clips.isEmpty || adding > 0 { photos(roomy).padding(.top, 20) }
                #if os(macOS)
                dropArea.padding(.top, 22)
                #endif
                if !roomy { choices.padding(.top, 24) }
            }
            .frame(maxWidth: 640, alignment: .leading)
            .padding(.horizontal, roomy ? 44 : 20).padding(.top, roomy ? 28 : 8).padding(.bottom, 32)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        #if os(iOS)
        .safeAreaInset(edge: .bottom) { bar(roomy, width) }
        #endif
    }

    private var editor: some View {
        PostEditor(text: bind(\.body), handle: handle, startWriting: starting, gotPhotos: add)
            .overlay(alignment: .topLeading) {
                if draft.body.isEmpty { Text("What’s going on?").font(.text(19)).foregroundStyle(Theme.faint).allowsHitTesting(false).accessibilityHidden(true) }
            }
    }

    // MARK: Photos

    private func photos(_ roomy: Bool) -> some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 8) {
                ForEach(draft.clips) { c in tile(c, roomy ? 160 : 138) }
                ForEach(draft.photos) { p in tile(p, roomy ? 160 : 138) }
                if adding > 0 {
                    VStack(spacing: 10) { ProgressView(); Text("Getting Ready").font(.text(13, .medium, .caption)).foregroundStyle(Theme.dim) }
                        .frame(width: roomy ? 160 : 138, height: roomy ? 160 : 138).background(Theme.card, in: .rect(cornerRadius: 12)).accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, roomy ? 0 : 20)
        }
        .scrollIndicators(.hidden).scrollClipDisabled().padding(.horizontal, roomy ? 0 : -20)
    }

    private func tile(_ p: DraftPhoto, _ size: CGFloat) -> some View {
        Button { describing = p } label: {
            Picture(url: p.remote.map { API.url($0.small) } ?? library.files.photo(id, p.id, small: true), alt: p.alt)
                .frame(width: size, height: size).clipShape(.rect(cornerRadius: 12))
                .overlay(alignment: .bottomLeading) {
                    Text(p.alt.isEmpty ? "Add ALT" : "ALT").font(.text(12, .bold, .caption)).foregroundStyle(p.alt.isEmpty ? Theme.accent : Theme.ink)
                        .padding(.horizontal, 7).padding(.vertical, 2).background(Theme.bg.opacity(0.84), in: .rect(cornerRadius: 6)).padding(6)
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(p.alt.isEmpty ? "Photo with no description. Add one." : p.alt)
        .overlay(alignment: .topTrailing) {
            Button { remove(p) } label: {
                Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.ink)
                    .frame(width: 26, height: 26).background(Theme.bg.opacity(0.84), in: .circle).padding(6).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityLabel("Remove Photo")
        }
        .contextMenu {
            Button("Edit Description") { describing = p }
            if draft.photos.first?.id != p.id { Button("Move to the Front") { move(p, to: 0) }; Button("Move Left") { shift(p, -1) } }
            if draft.photos.last?.id != p.id { Button("Move Right") { shift(p, 1) } }
            Button("Remove", role: .destructive) { remove(p) }
        }
        .draggable(p.id) { Color.clear.frame(width: 1, height: 1) }
        .dropDestination(for: String.self) { ids, _ in
            guard let from = draft.photos.first(where: { $0.id == ids.first }), let to = draft.photos.firstIndex(where: { $0.id == p.id }) else { return false }
            withAnimation { move(from, to: to) }
            return true
        }
    }

    private func tile(_ c: DraftClip, _ size: CGFloat) -> some View {
        Button { naming = c } label: {
            ClipThumb(type: c.type, still: library.still(c, in: id), alt: c.alt, seconds: c.seconds, size: size)
                .overlay(alignment: .bottomLeading) {
                    Text(c.alt.isEmpty ? "Describe" : c.alt).font(.text(12, .bold, .caption)).foregroundStyle(c.alt.isEmpty ? Theme.accent : Theme.ink).lineLimit(1)
                        .padding(.horizontal, 7).padding(.vertical, 2).background(Theme.bg.opacity(0.84), in: .rect(cornerRadius: 6)).padding(6)
                }
        }
        .buttonStyle(.plain)
        .overlay(alignment: .topTrailing) {
            Button { remove(c) } label: {
                Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.ink)
                    .frame(width: 26, height: 26).background(Theme.bg.opacity(0.84), in: .circle).padding(6).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityLabel(c.type == .video ? "Remove Video" : "Remove Recording")
        }
        .contextMenu {
            Button("Edit Description") { naming = c }
            if draft.clips.first?.id != c.id { Button("Move to the Front") { library.change(id) { d in if let i = d.clips.firstIndex(where: { $0.id == c.id }) { d.clips.insert(d.clips.remove(at: i), at: 0) } } } }
            Button("Remove", role: .destructive) { remove(c) }
        }
    }
    private func remove(_ c: DraftClip) { withAnimation { library.change(id) { $0.clips.removeAll { $0.id == c.id } } } }

    private func remove(_ p: DraftPhoto) { withAnimation { library.change(id) { $0.photos.removeAll { $0.id == p.id } } } }
    private func move(_ p: DraftPhoto, to: Int) {
        library.change(id) { d in
            guard let i = d.photos.firstIndex(where: { $0.id == p.id }) else { return }
            d.photos.insert(d.photos.remove(at: i), at: min(to, d.photos.count))
        }
    }
    private func shift(_ p: DraftPhoto, _ by: Int) { if let i = draft.photos.firstIndex(where: { $0.id == p.id }) { move(p, to: max(0, i + by)) } }
    private func add(_ sources: [PhotoSource]) {
        guard !sources.isEmpty else { return }
        adding += 1
        Task { await library.add(sources, to: id); adding -= 1 }
    }

    #if os(macOS)
    private var dropArea: some View {
        Button { importFiles = true } label: {
            Text("Drop photos, video or audio here, or click to choose").font(.text(15)).foregroundStyle(hot ? Theme.accent : Theme.dim)
                .frame(maxWidth: .infinity, minHeight: 74)
                .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(hot ? Theme.accent : Color(hex: 0x57514A), style: .init(lineWidth: 1.5, dash: [5, 4])) }
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
    #endif

    // MARK: Where it goes

    private var choices: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !draft.photos.isEmpty {
                Card {
                    HStack {
                        Text("Photos Page Title").font(.text(16)).foregroundStyle(Theme.ink)
                        TextField("Photos Page Title", text: bind(\.label), prompt: Text("Optional").foregroundStyle(Theme.faint))
                            .multilineTextAlignment(.trailing).textFieldStyle(.plain).font(.text(16)).foregroundStyle(Theme.soft).labelsHidden()
                    }
                }
            }
            if draft.live {
                Text("This changes the post on winnick.io. Copies on other networks stay as they were.").font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.dim)
            } else {
                Card {
                    ForEach(Service.allCases) { s in
                        ServiceToggle(service: s, detail: library.accounts?[s].connected == false ? "Not Connected" : looks[s.rawValue]?.summary, on: Binding(
                            get: { draft.services.contains(s) && library.accounts?[s].connected != false },
                            set: { on in library.change(id) { if on { $0.services.insert(s) } else { $0.services.remove(s) } } }
                        ))
                        .disabled(library.accounts?[s].connected == false)
                    }
                }
            }
        }
    }

    private var side: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                choices
                if !looks.isEmpty && !draft.live {
                    Text("How It’ll Look").font(.head(18, .headline)).foregroundStyle(Theme.ink).padding(.top, 10)
                    LookView(draft: draft, looks: looks, compact: true)
                }
            }
            .padding(20)
        }
        .scrollIndicators(.never)
    }

    // MARK: Tools

    @ToolbarContentBuilder private var tools: some ToolbarContent {
        #if os(macOS)
        ToolbarItemGroup {
            Button("Bold", systemImage: "bold") { handle.wrap("**", "**") }.keyboardShortcut("b")
            Button("Italic", systemImage: "italic") { handle.wrap("*", "*") }.keyboardShortcut("i")
            Button("Link", systemImage: "link") { startLink() }.keyboardShortcut("k")
        }
        ToolbarSpacer(.fixed)
        ToolbarItemGroup {
            Button("Photos", systemImage: "photo") { pickPhotos = true }
            Button("Voice Note", systemImage: "mic") { recording = true }
        }
        ToolbarSpacer(.flexible)
        #endif
        ToolbarItem(placement: .primaryAction) {
            Button { library.publish(id) } label: { Text(draft.live ? "Update" : "Publish").font(.text(16, .bold)).foregroundStyle(ready ? Theme.bg : Theme.dim) }
                .keyboardShortcut(.return, modifiers: .command).buttonStyle(.glassProminent).tint(Theme.accent)
                .disabled(!ready)
        }
    }

    #if os(iOS)
    private func bar(_ roomy: Bool, _ width: CGFloat) -> some View {
        // Six or seven icons at 46 points. Preview gets its name when there's room for it. If even the icons don't fit, the row scrolls.
        let room = min(560, width - 24) - 12
        return ScrollView(.horizontal) { buttons(roomy, words: room >= 46 * 6 + 120).frame(minWidth: max(0, room), minHeight: 56) }
            .scrollIndicators(.hidden).scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .frame(width: max(0, room), height: 56)
            .menuStyle(.button).buttonStyle(BarButton()).foregroundStyle(Theme.ink).clipShape(.capsule)
            .padding(.horizontal, 6).glassEffect(.regular.interactive(), in: .capsule).padding(.bottom, 8)
    }
    private func buttons(_ roomy: Bool, words: Bool) -> some View {
        HStack(spacing: 0) {
            Menu {
                Button("Photo Library", systemImage: "photo.on.rectangle") { pickPhotos = true }
                Button("Files", systemImage: "folder") { importFiles = true }
                if UIPasteboard.general.hasImages { Button("Paste", systemImage: "doc.on.clipboard") { paste() } }
            } label: { icon("photo", "Add Photos or Video") } primaryAction: { pickPhotos = true }
            if UIImagePickerController.isSourceTypeAvailable(.camera) || Demo.isOn { Button { camera = true } label: { icon("camera", "Take a Photo or Video") } }
            Button { recording = true } label: { icon("mic", "Record a Voice Note") }
            Button { startLink() } label: { icon("link", "Add a Link") }
            Button { handle.wrap("**", "**") } label: { icon("bold", "Bold") }.keyboardShortcut("b")
            Button { handle.wrap("*", "*") } label: { icon("italic", "Italic") }.keyboardShortcut("i")
            Spacer(minLength: 0)
            if !roomy && !draft.live {
                Button { looking = true } label: {
                    if words { Label("Preview", systemImage: "eye").font(.text(15, .semibold)).fixedSize().padding(.horizontal, 14).frame(minHeight: 44) } else { icon("eye", "Preview") }
                }
                .disabled(looks.isEmpty)
            }
        }
    }
    private func icon(_ name: String, _ label: String) -> some View {
        Image(systemName: name).font(.system(size: 19)).frame(width: 46, height: 46).contentShape(.rect).accessibilityLabel(label)
    }
    private func paste() {
        let images = UIPasteboard.general.images ?? []
        add(images.map { i in .data { i.jpegData(compressionQuality: 0.95) } })
    }
    #endif

    private func startLink() {
        link = ""
        #if os(iOS)
        if UIPasteboard.general.hasURLs, let u = UIPasteboard.general.url, u.scheme?.hasPrefix("http") == true { link = u.absoluteString }
        #endif
        linking = true
    }
    private func insertLink() {
        var u = link.trimmingCharacters(in: .whitespaces)
        guard !u.isEmpty else { return }
        if !u.contains("://") { u = "https://" + u }
        if handle.hasSelection { handle.wrap("[", "](\(u))") } else { handle.wrap(u, "") }
    }
}

/// A video or recording from another app, copied before that app takes it back.
struct BorrowedFile: Transferable {
    var url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { BorrowedFile(url: try PreparedClip.keep($0.file)) }
    }
}
enum Dropped: Transferable {
    case photo(Data), clip(URL)
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { Dropped.clip(try PreparedClip.keep($0.file)) }
        FileRepresentation(importedContentType: .audio) { Dropped.clip(try PreparedClip.keep($0.file)) }
        DataRepresentation(importedContentType: .image) { Dropped.photo($0) }
    }
}

/// The words that describe a photo to people who can't see it.
struct Describe: View {
    var draft: String
    var photo: DraftPhoto
    @Environment(Library.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Picture(url: photo.remote.map { API.url($0.small) } ?? library.files.photo(draft, photo.id, small: true), alt: "")
                        .aspectRatio(CGFloat(max(photo.w, 1)) / CGFloat(max(photo.h, 1)), contentMode: .fit).frame(maxHeight: 300).clipShape(.rect(cornerRadius: 14))
                    TextField("Description", text: $text, prompt: Text("What’s in this photo?").foregroundStyle(Theme.faint), axis: .vertical)
                        .textFieldStyle(.plain).font(.text(18)).foregroundStyle(Theme.ink).lineLimit(2...8).focused($focused)
                    Text("For people using a screen reader. It goes to every network with the photo.").font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.dim)
                }
                .padding(20)
            }
            .background(Theme.bg).navigationTitle("Photo Description")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { save() } }
            }
        }
        #if os(macOS)
        .frame(width: 460, height: 520)
        #endif
        .preferredColorScheme(.dark)
        .onAppear { text = photo.alt; focused = true }
    }
    private func save() {
        library.change(draft) { d in if let i = d.photos.firstIndex(where: { $0.id == photo.id }) { d.photos[i].alt = text.trimmingCharacters(in: .whitespacesAndNewlines) } }
        dismiss()
    }
}

struct DescribeClip: View {
    var draft: String
    var clip: DraftClip
    @Environment(Library.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    let url = library.address(clip, in: draft)
                    if clip.type == .video {
                        Film(url: url, still: library.still(clip, in: draft), w: clip.w, h: clip.h, alt: clip.alt).frame(maxHeight: 340).clipShape(.rect(cornerRadius: 14))
                    } else { SoundBar(url: url, seconds: clip.seconds, alt: "") }
                    TextField("Description", text: $text, prompt: Text(clip.type == .video ? "What happens in this video?" : "What’s this recording?").foregroundStyle(Theme.faint), axis: .vertical)
                        .textFieldStyle(.plain).font(.text(18)).foregroundStyle(Theme.ink).lineLimit(2...8)
                    Text(clip.type == .video ? "For people using a screen reader. It goes to every network with the video." : "Shown under the player on winnick.io, and sent along to Mastodon.").font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.dim)
                }
                .padding(20)
            }
            .background(Theme.bg).navigationTitle(clip.type == .video ? "Video Description" : "Recording Description")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { save() } }
            }
        }
        #if os(macOS)
        .frame(width: 480, height: 560)
        #endif
        .preferredColorScheme(.dark)
        .onAppear { text = clip.alt }
    }
    private func save() {
        library.change(draft) { d in if let i = d.clips.firstIndex(where: { $0.id == clip.id }) { d.clips[i].alt = text.trimmingCharacters(in: .whitespacesAndNewlines) } }
        dismiss()
    }
}

/// While a post goes out, or when it couldn't.
struct SendingView: View {
    var id: String
    @Environment(Library.self) private var library
    var body: some View {
        let d = library.draft(id)
        VStack(spacing: 16) {
            if let p = d?.problem {
                Text("It Didn’t Go Out").font(.head(26)).foregroundStyle(Theme.ink)
                Text(p).font(.text(17)).foregroundStyle(Theme.dim)
                HStack(spacing: 12) {
                    Button("Keep Editing") { library.resume(id) }.font(.text(16, .semibold)).foregroundStyle(Theme.link).buttonStyle(.plain).padding(12)
                    Button("Try Again") { library.publish(id) }.buttonStyle(MainButton())
                }
            } else if let part = library.progress[id] {
                ProgressView(value: part).tint(Theme.accent).frame(maxWidth: 280)
                Text("Uploading, \(Int(part * 100))%").font(.text(18, .medium)).monospacedDigit().foregroundStyle(Theme.soft)
                Text("You can leave the app. It keeps going and publishes when it’s done.").font(.text(16)).foregroundStyle(Theme.dim).frame(maxWidth: 360)
                Button("Keep Editing") { library.resume(id) }.font(.text(16, .semibold)).foregroundStyle(Theme.link).buttonStyle(.plain).padding(12)
            } else if library.sending.contains(id) {
                ProgressView().controlSize(.large)
                Text(d?.live == true ? "Updating…" : "Publishing…").font(.text(18, .medium)).foregroundStyle(Theme.soft)
            } else {
                Text("Waiting for a Connection").font(.head(26)).foregroundStyle(Theme.ink)
                Text("It’ll go out by itself when you’re back online.").font(.text(17)).foregroundStyle(Theme.dim)
                Button("Keep Editing") { library.resume(id) }.font(.text(16, .semibold)).foregroundStyle(Theme.link).buttonStyle(.plain).padding(12)
            }
        }
        .multilineTextAlignment(.center).padding(28).frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.bg)
    }
}

#if os(iOS)
struct Camera: UIViewControllerRepresentable {
    var took: (PhotoSource) -> Void
    @Environment(\.dismiss) private var dismiss
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let c = UIImagePickerController()
        c.sourceType = .camera
        c.mediaTypes = [UTType.image.identifier, UTType.movie.identifier]
        c.videoQuality = .typeHigh
        c.videoMaximumDuration = 600
        c.delegate = context.coordinator
        return c
    }
    func updateUIViewController(_ c: UIImagePickerController, context: Context) {}
    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: Camera
        init(_ p: Camera) { parent = p }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let u = (info[.mediaURL] as? URL).flatMap({ try? PreparedClip.keep($0) }) { parent.took(.clip { u }) }
            else if let i = info[.originalImage] as? UIImage, let d = i.jpegData(compressionQuality: 0.95) { parent.took(.data { d }) }
            parent.dismiss()
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }
    }
}
#endif
