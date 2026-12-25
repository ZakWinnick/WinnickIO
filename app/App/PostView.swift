import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers

struct PostView: View {
    var id: String
    @Environment(Library.self) private var library
    @Environment(Navigator.self) private var nav
    @Environment(\.openURL) private var openURL
    @State private var deleting = false
    @State private var retrying: Service?

    var body: some View {
        if let p = library.post(id) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if !p.photos.isEmpty { hero(p) }
                    if !p.clips.isEmpty { clips(p) }
                    VStack(alignment: .leading, spacing: 0) {
                        if !p.title.isEmpty { Text(p.title).font(.head(30)).tracking(-0.6).foregroundStyle(Theme.ink).padding(.bottom, 12) }
                        if !p.body.isEmpty { Text(Markup.rich(p.body)).font(.text(18)).lineSpacing(6).foregroundStyle(Theme.ink).textSelection(.enabled) }
                        Text(p.isDraft ? "Draft" : p.publishedAt.formatted(date: .long, time: .shortened)).font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.dim).padding(.top, 10)
                        if !p.isDraft { places(p).padding(.top, 22); elsewhere(p).padding(.top, 12) }
                    }
                    .padding(20)
                }
                .frame(maxWidth: 680).frame(maxWidth: .infinity)
            }
            .background(Theme.bg)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { tools(p) }
            .task(id: p.isSending) { await library.follow(id) }
            .confirmationDialog("Delete This Post?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { Task { nav.open = nil; _ = await library.delete(p) } }
            } message: { Text(p.isDraft ? "The draft will be gone for good." : "It comes off winnick.io. Copies on other networks stay up.") }
        }
    }

    @ViewBuilder private func hero(_ p: Post) -> some View {
        #if os(iOS)
        TabView {
            ForEach(p.photos, id: \.src) { Picture(url: API.url($0.src), alt: $0.alt) }
        }
        .tabViewStyle(.page(indexDisplayMode: p.photos.count > 1 ? .automatic : .never))
        .aspectRatio(ratio(p), contentMode: .fit)
        #else
        ScrollView(.horizontal) {
            HStack(spacing: 6) { ForEach(p.photos, id: \.src) { Picture(url: API.url($0.small), alt: $0.alt).aspectRatio(CGFloat(max($0.w, 1)) / CGFloat(max($0.h, 1)), contentMode: .fit).frame(height: 340) } }
        }
        .padding(.horizontal, 20).padding(.top, 20)
        #endif
    }
    private func clips(_ p: Post) -> some View {
        VStack(spacing: 12) {
            ForEach(p.clips, id: \.src) { c in
                if c.type == .video {
                    Film(url: API.url(c.src), still: c.poster.map(API.url), w: c.w, h: c.h, alt: c.alt).frame(maxHeight: 520).clipShape(.rect(cornerRadius: 14))
                } else { SoundBar(url: API.url(c.src), seconds: c.seconds, alt: c.alt) }
            }
        }
        .padding(.horizontal, 20).padding(.top, 20)
    }
    private func ratio(_ p: Post) -> CGFloat {
        guard let f = p.photos.first, f.w > 0, f.h > 0 else { return 1 }
        return min(1.6, max(0.8, CGFloat(f.w) / CGFloat(f.h)))
    }

    private func places(_ p: Post) -> some View {
        Card {
            row("winnick.io") { view(p.url) }
            ForEach(Service.allCases) { s in
                switch p.delivery(to: s) {
                case nil: EmptyView()
                case .sending: row(s.name) { ProgressView().controlSize(.small) }
                case .sent(let u): row(s.name) { if let u { view(u) } }
                case .failed(let why):
                    row(s.name, why) {
                        if retrying == s { ProgressView().controlSize(.small) } else {
                            Button("Retry") { retrying = s; Task { await library.resend(p, to: s); retrying = nil } }.font(.text(16, .bold)).foregroundStyle(Theme.accent).buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }

    /// Glass and Day One have no way in but their own apps, so these hand the post over.
    private func elsewhere(_ p: Post) -> some View {
        Card {
            if !p.photos.isEmpty {
                row("Glass") {
                    ShareLink(items: p.photos.prefix(10).map(SentPhoto.init)) { _ in SharePreview("Photo") } label: { handOver }.buttonStyle(.plain)
                }
            }
            row("Day One") {
                Button { toDayOne(p) } label: { handOver }.buttonStyle(.plain)
            }
        }
    }

    private func toDayOne(_ p: Post) {
        let words = (p.title.isEmpty ? "" : "# \(p.title)\n\n") + Markup.markdown(p.body) + (p.label.map { "\n\n\($0)" } ?? "")
        Task {
            var q = [URLQueryItem(name: "entry", value: words)]
            // Day One's address takes one photo, through the clipboard.
            if let f = p.photos.first, let (d, _) = try? await URLSession.shared.data(from: API.url(f.src)) {
                #if os(iOS)
                UIPasteboard.general.setData(d, forPasteboardType: UTType.jpeg.identifier)
                #else
                NSPasteboard.general.clearContents()
                if let i = NSImage(data: d) { NSPasteboard.general.writeObjects([i]) }
                #endif
                q.append(.init(name: "imageClipboard", value: "1"))
            }
            var u = URLComponents(string: "dayone://post")!
            u.queryItems = q
            guard let url = u.url else { return }
            openURL(url) { ok in if !ok { library.problem = "Day One isn’t installed on this device." } }
        }
    }

    private func row<R: View>(_ name: String, _ detail: String? = nil, @ViewBuilder _ trailing: () -> R) -> some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(.text(16)).foregroundStyle(Theme.ink)
                if let detail { Text(detail).font(.text(14, .regular, .footnote)).foregroundStyle(Theme.dim) }
            }
            Spacer(minLength: 0)
            trailing()
        }
        .padding(.vertical, 6)
    }
    private func view(_ u: URL) -> some View { Link(destination: u) { label("View") } }
    private var handOver: some View { label("Send") }
    private func label(_ t: String) -> some View {
        HStack(spacing: 6) { Text(t); Image(systemName: "arrow.up.right").font(.system(size: 13, weight: .semibold)) }
            .font(.text(16, .semibold)).foregroundStyle(Theme.link).frame(minHeight: 40).contentShape(.rect)
    }

    @ToolbarContentBuilder private func tools(_ p: Post) -> some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Menu {
                Button("Edit", systemImage: "pencil") { nav.open = .draft(library.edit(p).id) }
                if !p.isDraft { ShareLink("Share", item: p.url) }
                Button("Delete", systemImage: "trash", role: .destructive) { deleting = true }
            } label: { Label("More", systemImage: "ellipsis") }.tint(Theme.ink).menuIndicator(.hidden)
        }
    }
}

/// A photo that downloads when another app asks for it.
struct SentPhoto: Transferable, Identifiable {
    var photo: Photo
    var id: String { photo.src }
    init(_ p: Photo) { photo = p }

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .jpeg) { p in SentTransferredFile(try await p.file()) }
    }
    func file() async throws -> URL {
        let (tmp, _) = try await URLSession.shared.download(from: API.url(photo.src))
        let to = URL.temporaryDirectory.appending(path: UUID().uuidString + ".jpg")
        try FileManager.default.moveItem(at: tmp, to: to)
        return to
    }
}
