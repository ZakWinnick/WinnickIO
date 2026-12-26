import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The page behind "winnick.io" in the share sheet.
@objc(ShareViewController) final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .dark
        view.backgroundColor = UIColor(Theme.bg)
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let page = SharePage(items: items) { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }
        let host = UIHostingController(rootView: page.preferredColorScheme(.dark))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }
}

struct SharePage: View {
    var items: [NSExtensionItem]
    var close: () -> Void
    @State private var library = Library()
    @State private var id: String?
    @State private var loading = true
    @State private var sent = false

    private static let gone = Draft()
    private var draft: Draft { id.flatMap(library.draft) ?? Self.gone }
    private func bind<T>(_ key: WritableKeyPath<Draft, T>) -> Binding<T> {
        Binding(get: { draft[keyPath: key] }, set: { v in if let id { library.change(id) { $0[keyPath: key] = v } } })
    }

    var body: some View {
        NavigationStack {
            Group {
                if library.token == nil { message("Not Connected", "Open the winnick.io app and sign in first.") }
                else if sent { message("Published", "It’s on winnick.io.") }
                else if draft.goal == .publish { progress }
                else { form }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.bg)
            .navigationTitle("New Post").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { if let id, draft.goal == nil { library.discard(id) }; close() } }
                if library.token != nil && !sent && draft.goal == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Publish") { publish() }.font(.text(16, .bold)).buttonStyle(.glassProminent).tint(Theme.accent).foregroundStyle(loading || draft.isEmpty ? Theme.dim : Theme.bg).disabled(loading || draft.isEmpty)
                    }
                }
            }
        }
        .tint(Theme.link)
        .task { await load() }
    }

    private var form: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                TextField("Post", text: bind(\.body), prompt: Text("What’s going on?").foregroundStyle(Theme.faint), axis: .vertical)
                    .font(.text(19)).foregroundStyle(Theme.ink).lineLimit(3...12)
                if loading { HStack(spacing: 12) { ProgressView(); Text("Getting Ready").font(.text(16)).foregroundStyle(Theme.dim) }.frame(maxWidth: .infinity) }
                if let p = library.problem { Text(p).font(.text(15)).foregroundStyle(Theme.accent) }
                if let id { ForEach(draft.clips) { c in clipRow(c, id) } }
                if !draft.photos.isEmpty, let id {
                    ForEach(draft.photos) { p in
                        HStack(spacing: 14) {
                            Picture(url: library.files.photo(id, p.id, small: true), alt: p.alt).frame(width: 72, height: 72).clipShape(.rect(cornerRadius: 10))
                            TextField("Photo Description", text: Binding(get: { p.alt }, set: { v in library.change(id) { d in if let i = d.photos.firstIndex(where: { $0.id == p.id }) { d.photos[i].alt = v } } }), prompt: Text("Photo Description").foregroundStyle(Theme.faint), axis: .vertical)
                                .font(.text(16)).foregroundStyle(Theme.ink).lineLimit(1...3)
                        }
                    }
                    Card {
                        HStack {
                            Text("Photos Page Title").font(.text(16)).foregroundStyle(Theme.ink)
                            TextField("Photos Page Title", text: bind(\.label), prompt: Text("Optional").foregroundStyle(Theme.faint)).multilineTextAlignment(.trailing).font(.text(16)).foregroundStyle(Theme.soft)
                        }
                    }
                }
                Card {
                    ForEach(Service.allCases.filter { library.accounts?[$0].connected != false }) { s in
                        ServiceToggle(service: s, on: Binding(get: { draft.services.contains(s) }, set: { on in if let id { library.change(id) { if on { $0.services.insert(s) } else { $0.services.remove(s) } } } }))
                    }
                }
                Button("Save as a Draft") { if let id { library.close(id); finishSaving(id) } }
                    .font(.text(16, .semibold)).foregroundStyle(Theme.link).frame(maxWidth: .infinity, minHeight: 48).disabled(loading || draft.isEmpty)
            }
            .padding(20)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func clipRow(_ c: DraftClip, _ id: String) -> some View {
        HStack(spacing: 14) {
            ClipThumb(type: c.type, still: library.still(c, in: id), alt: c.alt, seconds: c.seconds, size: 72)
            VStack(alignment: .leading, spacing: 2) {
                TextField("Description", text: Binding(get: { c.alt }, set: { v in library.change(id) { d in if let i = d.clips.firstIndex(where: { $0.id == c.id }) { d.clips[i].alt = v } } }), prompt: Text(c.type == .video ? "Video Description" : "Recording Description").foregroundStyle(Theme.faint), axis: .vertical)
                    .font(.text(16)).foregroundStyle(Theme.ink).lineLimit(1...3)
                Text(c.seconds.clock).font(.text(14)).monospacedDigit().foregroundStyle(Theme.dim)
            }
        }
    }

    private var progress: some View {
        VStack(spacing: 14) {
            if let p = draft.problem {
                Text("It Didn’t Go Out").font(.head(24)).foregroundStyle(Theme.ink)
                Text(p + " It’s saved in the app.").font(.text(16)).foregroundStyle(Theme.dim)
            } else if let id, let part = library.progress[id] {
                ProgressView(value: part).tint(Theme.accent).frame(maxWidth: 260)
                Text("Uploading, \(Int(part * 100))%").font(.text(17, .medium)).monospacedDigit().foregroundStyle(Theme.soft)
                Text("Keep this open. If you close it, the app finishes when you open it.").font(.text(16)).foregroundStyle(Theme.dim)
            } else if let id, library.sending.contains(id) {
                ProgressView().controlSize(.large)
                Text("Publishing…").font(.text(17, .medium)).foregroundStyle(Theme.soft)
            } else {
                Text("Saved").font(.head(24)).foregroundStyle(Theme.ink)
                Text("It’ll go out when you’re back online and open the app.").font(.text(16)).foregroundStyle(Theme.dim)
            }
        }
        .multilineTextAlignment(.center).padding(28)
    }
    private func message(_ title: String, _ words: String) -> some View {
        VStack(spacing: 10) { Text(title).font(.head(26)).foregroundStyle(Theme.ink); Text(words).font(.text(17)).foregroundStyle(Theme.dim) }.multilineTextAlignment(.center).padding(28)
    }

    private func publish() {
        guard let id else { return }
        library.publish(id)
        Task {
            await wait(id)
            guard library.draft(id) == nil else { return }
            sent = true
            try? await Task.sleep(for: .seconds(1))
            close()
        }
    }
    private func finishSaving(_ id: String) { Task { await wait(id); close() } }
    /// Until it's sent, or it's clear that it can't be right now.
    private func wait(_ id: String) async {
        try? await Task.sleep(for: .milliseconds(100))
        while library.sending.contains(id) { try? await Task.sleep(for: .milliseconds(150)) }
    }

    private func load() async {
        guard library.token != nil, id == nil else { return }
        let d = library.newDraft()
        id = d.id
        var words: [String] = []
        for item in items {
            for p in item.attachments ?? [] {
                if let type = [UTType.movie, .audio].first(where: { p.hasItemConformingToTypeIdentifier($0.identifier) }) {
                    nonisolated(unsafe) let source = p
                    await library.add([.clip { try await source.borrowed(type) }], to: d.id)
                } else if p.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                    nonisolated(unsafe) let source = p
                    await library.add([PhotoSource { .photo(try await source.prepared()) }], to: d.id)
                } else if p.hasItemConformingToTypeIdentifier(UTType.url.identifier), let u = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, !u.isFileURL {
                    let title = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    words.append(title.isEmpty || title.hasPrefix("http") ? u.absoluteString : "[\(title)](\(u.absoluteString))")
                } else if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier), let t = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                    words.append(t)
                }
            }
        }
        if !words.isEmpty { library.change(d.id) { $0.body = words.joined(separator: "\n\n") } }
        loading = false
    }
}

private extension NSItemProvider {
    /// A copy of the shared video or recording, made before the other app takes it back.
    func borrowed(_ type: UTType) async throws -> URL {
        try await withCheckedThrowingContinuation { done in
            _ = loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
                guard let url else { return done.resume(throwing: error ?? PreparedClip.Unreadable()) }
                done.resume(with: Result { try PreparedClip.keep(url) })
            }
        }
    }
    /// Reads the shared photo from its file, so big photos fit in the little memory a share sheet gets.
    func prepared() async throws -> Prepared {
        try await withCheckedThrowingContinuation { done in
            _ = loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, error in
                guard let url else { return done.resume(throwing: error ?? Prepared.Unreadable()) }
                done.resume(with: Result { try Prepared.make(url) })
            }
        }
    }
}
