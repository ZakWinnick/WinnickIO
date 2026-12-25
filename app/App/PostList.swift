import SwiftUI

struct PostList: View {
    @Environment(Library.self) private var library
    @Environment(Navigator.self) private var nav
    @State private var search = ""
    @State private var showSettings = false
    @State private var deleting: Post?
    /// Beside the open post, rather than on its own. Rows are smaller then.
    var wide: Bool

    private func hit(_ words: String...) -> Bool {
        let q = search.trimmingCharacters(in: .whitespaces)
        return q.isEmpty || words.contains { $0.localizedStandardContains(q) }
    }

    /// On iPad the system outlines the chosen row in blue, so there the rows open posts themselves.
    @ViewBuilder private func list<C: View>(@ViewBuilder _ rows: () -> C) -> some View {
        @Bindable var nav = nav
        #if os(iOS)
        if wide { List { rows() } } else { List(selection: $nav.open) { rows() } }
        #else
        List(selection: $nav.open) { rows() }
        #endif
    }
    @ViewBuilder private func opens<V: View>(_ item: Navigator.Item, _ v: V) -> some View {
        #if os(iOS)
        if wide {
            Button { nav.open = item } label: { v.contentShape(.rect) }.buttonStyle(.plain).accessibilityAddTraits(nav.open == item ? .isSelected : [])
        } else { v.tag(item) }
        #else
        v.tag(item)
        #endif
    }

    var body: some View {
        list {
            ForEach(library.drafts.filter { hit($0.title, $0.body) && !($0.isEmpty && nav.open != .draft($0.id)) }) { d in
                opens(.draft(d.id), DraftRow(draft: d)).row(wide, nav.open == .draft(d.id))
                    .swipeActions { Button("Delete", role: .destructive) { remove(d) } }
                    .contextMenu { Button("Delete Draft", role: .destructive) { remove(d) } }
            }
            ForEach(library.siteDrafts.filter { p in hit(p.title, p.body) && library.draft(p.id) == nil }) { p in
                opens(.post(p.id), SavedDraftRow(post: p)).row(wide, nav.open == .post(p.id))
                    .swipeActions { Button("Delete", role: .destructive) { deleting = p } }
            }
            ForEach(library.posts.filter { hit($0.title, $0.body, $0.label ?? "") }) { p in
                opens(.post(p.id), PostRow(post: p, wide: wide)).row(wide, nav.open == .post(p.id))
                    .contextMenu {
                        Button("Edit") { nav.open = .draft(library.edit(p).id) }
                        ShareLink("Share", item: p.url)
                        Button("Delete", role: .destructive) { deleting = p }
                    }
            }
            if library.hasOlder && search.isEmpty {
                ProgressView().frame(maxWidth: .infinity).row(wide).task { await library.loadOlder() }
            }
        }
        .listStyle(.plain).scrollContentBackground(.hidden).focusEffectDisabled()
        #if os(macOS)
        .background(PlainSelection())
        #endif
        .background(wide ? Theme.side : Theme.bg)
        .overlay {
            if library.posts.isEmpty && library.drafts.isEmpty && !library.isLoading {
                Text("No Posts Yet").font(.head(22)).foregroundStyle(Theme.dim)
            }
        }
        .navigationTitle("Posts")
        .refreshable { await library.refresh() }
        #if os(macOS)
        .searchable(text: $search, placement: .sidebar, prompt: "Search")
        #else
        .searchable(text: $search, prompt: "Search")
        #endif
        .toolbar { tools }
        .sheet(isPresented: $showSettings) { NavigationStack { SettingsView() }.preferredColorScheme(.dark) }
        .confirmationDialog("Delete This Post?", isPresented: .init(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { p in
            Button("Delete", role: .destructive) { Task { if nav.open == .post(p.id) { nav.open = nil }; _ = await library.delete(p) } }
        } message: { p in Text(p.isDraft ? "The draft will be gone for good." : "It comes off winnick.io. Copies on other networks stay up.") }
    }

    private func remove(_ d: Draft) {
        // A draft that's also on the site is deleted there too. An edit to a live post is only undone.
        if d.onSite, !d.live, let p = library.post(d.id) { deleting = p; return }
        if nav.open == .draft(d.id) { nav.open = nil }
        library.discard(d.id)
    }

    @ToolbarContentBuilder private var tools: some ToolbarContent {
        #if os(iOS)
        ToolbarItem(placement: .largeTitle) { Text("Posts").font(.head(38, .largeTitle)).tracking(-1).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading) }
        ToolbarItem(placement: .topBarTrailing) { Button("Settings", systemImage: "slider.horizontal.3") { showSettings = true }.tint(Theme.ink) }
        if wide {
            ToolbarItem(placement: .topBarTrailing) { Button("New Post", systemImage: "plus") { nav.wantsNewPost = true }.tint(Theme.ink) }
        } else {
            DefaultToolbarItem(kind: .search, placement: .bottomBar)
            ToolbarSpacer(.flexible, placement: .bottomBar)
            ToolbarItem(placement: .bottomBar) {
                Button { nav.wantsNewPost = true } label: { Label("New Post", systemImage: "plus").labelStyle(.titleAndIcon).font(.text(17, .bold)).foregroundStyle(Theme.bg) }
                    .buttonStyle(.glassProminent).tint(Theme.accent)
            }
        }
        #else
        ToolbarItem { Button("New Post", systemImage: "square.and.pencil") { nav.wantsNewPost = true } }
        #endif
    }
}

private extension View {
    func row(_ wide: Bool, _ open: Bool = false) -> some View {
        listRowSeparatorTint(Theme.line).listRowSeparator(wide ? .hidden : .visible)
            .listRowInsets(.init(top: wide ? 9 : 16, leading: wide ? 14 : 20, bottom: wide ? 9 : 16, trailing: wide ? 14 : 20))
            .listRowBackground(RoundedRectangle(cornerRadius: 14).fill(wide && open ? Theme.raised : .clear).padding(.horizontal, wide ? 6 : 0))
    }
}

private struct Thumb: View {
    var url: URL, alt: String, size: CGFloat
    var body: some View { Picture(url: url, alt: alt).frame(width: size, height: size).clipShape(.rect(cornerRadius: size > 80 ? 12 : 10)) }
}

private struct DraftRow: View {
    @Environment(Library.self) private var library
    var draft: Draft
    var body: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                Text(draft.live ? "Unsent Changes" : draft.goal == .publish ? (library.progress[draft.id].map { "Uploading, \(Int($0 * 100))%" } ?? "Waiting to Go Out") : "Draft").font(.text(14, .semibold, .footnote)).foregroundStyle(Theme.accent)
                Text(draft.name).font(.text(16)).foregroundStyle(Theme.ink).lineLimit(2)
                if let p = draft.problem { Text(p).font(.text(14, .regular, .footnote)).foregroundStyle(Theme.dim).lineLimit(2) }
            }
            Spacer(minLength: 0)
            if let c = draft.clips.first { ClipThumb(type: c.type, still: library.still(c, in: draft.id), alt: c.alt, seconds: c.seconds, size: 58) }
            else if let p = draft.photos.first { Thumb(url: p.remote.map { API.url($0.small) } ?? library.files.photo(draft.id, p.id, small: true), alt: p.alt, size: 58) }
        }
    }
}

private struct SavedDraftRow: View {
    var post: Post
    var body: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Draft").font(.text(14, .semibold, .footnote)).foregroundStyle(Theme.accent)
                Text(Draft(editing: post).name).font(.text(16)).foregroundStyle(Theme.ink).lineLimit(2)
            }
            Spacer(minLength: 0)
            if let c = post.clips.first { ClipThumb(type: c.type, still: c.smallPoster.map(API.url), alt: c.alt, seconds: c.seconds, size: 58) }
            else if let p = post.photos.first { Thumb(url: API.url(p.small), alt: p.alt, size: 58) }
        }
    }
}

private struct PostRow: View {
    var post: Post
    var wide: Bool

    private var where_: String {
        if post.fromInstagram { return "From Instagram" }
        if Service.allCases.contains(where: { if case .failed = post.delivery(to: $0) { true } else { false } }) { return "Didn’t Reach Everywhere" }
        return post.sentServices.map(\.name).joined(separator: ", ")
    }
    private var day: String { post.publishedAt.formatted(Calendar.current.isDate(post.publishedAt, equalTo: .now, toGranularity: .year) ? .dateTime.month(.wide).day() : .dateTime.month(.wide).day().year()) }
    private var text: String { post.plainText }

    var body: some View {
        if !wide && post.photos.count > 2 && post.clips.isEmpty { gallery } else { line }
    }

    private var gallery: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                ForEach(post.photos.prefix(3), id: \.src) { p in Picture(url: API.url(p.small), alt: p.alt).aspectRatio(1, contentMode: .fit) }
            }
            .clipShape(.rect(cornerRadius: 12))
            words.padding(.top, text.isEmpty && post.title.isEmpty ? 6 : 12)
            HStack { Text(day); Spacer(); Text(where_) }.font(.text(14, .regular, .footnote)).foregroundStyle(Theme.dim).padding(.top, 4)
        }
    }

    private var line: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                words
                if !wide && !(post.photos.isEmpty && post.clips.isEmpty) { Spacer(minLength: 8) }
                Text(wide && !where_.isEmpty ? "\(day), \(where_)" : day).font(.text(14, .regular, .footnote)).foregroundStyle(Theme.dim).lineLimit(1)
                if !wide && !where_.isEmpty { Text(where_).font(.text(14, .regular, .footnote)).foregroundStyle(Theme.dim).padding(.top, -4) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let c = post.clips.first { ClipThumb(type: c.type, still: c.smallPoster.map(API.url), alt: c.alt, seconds: c.seconds, size: wide ? 58 : 112) }
            else if let p = post.photos.first { Thumb(url: API.url(p.small), alt: p.alt, size: wide ? 58 : 112) }
        }
    }

    @ViewBuilder private var words: some View {
        if !post.title.isEmpty {
            Text(post.title).font(wide ? .text(16, .semibold) : .head(21, .title3)).foregroundStyle(Theme.ink).lineLimit(wide ? 2 : 4)
            if !wide { Text(text).font(.text(16)).foregroundStyle(Theme.soft).lineLimit(2) }
        } else if !text.isEmpty {
            Text(text).font(.text(wide ? 16 : 17)).foregroundStyle(Theme.ink).lineLimit(wide ? 2 : 4)
        } else if wide {
            Text(Draft(editing: post).name).font(.text(16)).foregroundStyle(Theme.soft)
        }
    }
}

#if os(macOS)
/// Turns off the table's own highlight, so rows can draw a softer one. Arrow keys still work.
private struct PlainSelection: NSViewRepresentable {
    final class Finder: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            DispatchQueue.main.async { [weak self] in
                var v = self?.superview
                while let x = v {
                    if let t = x.firstTable { t.selectionHighlightStyle = .none; return }
                    v = x.superview
                }
            }
        }
    }
    func makeNSView(context: Context) -> Finder { Finder() }
    func updateNSView(_ v: Finder, context: Context) {}
}
private extension NSView {
    var firstTable: NSTableView? { (self as? NSTableView) ?? subviews.lazy.compactMap(\.firstTable).first }
}
#endif
