import SwiftUI

/// The post as each place will show it.
struct LookView: View {
    var draft: Draft
    var looks: [String: Look]
    var compact = false
    @Environment(Library.self) private var library
    @State var place = "bluesky"

    private var places: [(String, String)] { [("site", "winnick.io")] + Service.allCases.filter { library.accounts?[$0].connected != false }.map { ($0.rawValue, $0.name) } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 3) {
                ForEach(places, id: \.0) { key, name in
                    Button { place = key } label: {
                        Text(name).font(.text(compact ? 13 : 15, .semibold)).foregroundStyle(place == key ? Theme.bg : Theme.soft).lineLimit(1).minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity, minHeight: compact ? 32 : 40).background(place == key ? Theme.ink : .clear, in: .capsule).contentShape(.capsule)
                    }
                    .buttonStyle(.plain).accessibilityAddTraits(place == key ? .isSelected : [])
                }
            }
            .padding(3).background(Theme.card, in: .capsule)
            if place == "site" { site } else if let l = looks[place] { network(l) }
        }
    }

    private var site: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(Date.now, format: .dateTime.month(.wide).day().year()).font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.dim)
            if !draft.title.isEmpty { Text(draft.title).font(.head(compact ? 22 : 30)).tracking(-0.6).foregroundStyle(Theme.ink) }
            if !draft.body.isEmpty { Text(Markup.rich(draft.body)).font(.text(compact ? 15 : 18)).lineSpacing(5).foregroundStyle(Theme.ink) }
            ForEach(draft.clips) { clip($0) }
            Mosaic(photos: draft.photos, draft: draft.id)
        }
    }

    private func network(_ l: Look) -> some View {
        let handle = Service(rawValue: place).flatMap { library.accounts?[$0].handle } ?? ""
        return VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(l.posts.enumerated()), id: \.offset) { i, p in
                VStack(alignment: .leading, spacing: 6) {
                    Text("\(Text("Zak Winnick").font(.text(compact ? 15 : 16, .bold)).foregroundStyle(Theme.ink)) \(Text("@" + handle).foregroundStyle(Theme.dim))").font(.text(compact ? 15 : 16)).lineLimit(1)
                    if !p.text.isEmpty { Text(p.text).font(.text(compact ? 15 : 17)).foregroundStyle(Theme.ink).textSelection(.enabled) }
                    if p.photos > 0 { Mosaic(photos: slice(l, i), draft: draft.id).padding(.top, 6) }
                    if let n = p.clip, draft.clips.indices.contains(n) { clip(draft.clips[n]).padding(.top, 6) }
                    if p.card == true { card.padding(.top, 6) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(16).background(Theme.card, in: .rect(cornerRadius: 16))
            }
            if let n = l.note { Text(n).font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.dim).padding(.horizontal, 4) }
            Text(note(l)).font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.dim).padding(.horizontal, 4)
        }
    }

    @ViewBuilder private func clip(_ c: DraftClip) -> some View {
        if c.type == .video {
            Color.clear.aspectRatio(max(0.75, min(1.9, CGFloat(max(c.w, 1)) / CGFloat(max(c.h, 1)))), contentMode: .fit)
                .overlay { if let s = library.still(c, in: draft.id) { Picture(url: s, alt: c.alt.isEmpty ? "Video" : c.alt) } }
                .overlay { PlayMark(size: compact ? 40 : 54) }.clipShape(.rect(cornerRadius: 12))
        } else {
            HStack(spacing: 12) {
                PlayMark(size: 38)
                Text(c.alt.isEmpty ? "Recording" : c.alt).font(.text(15)).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer(minLength: 0)
                Text(c.seconds.clock).font(.text(14)).monospacedDigit().foregroundStyle(Theme.dim)
            }
            .padding(10).background(Theme.raised, in: .rect(cornerRadius: 12))
        }
    }
    private var card: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(draft.title.isEmpty ? (draft.clips.first?.type == .audio ? "Listen on winnick.io" : "Watch on winnick.io") : draft.title).font(.text(15, .semibold)).foregroundStyle(Theme.ink)
            Text("winnick.io").font(.text(14)).foregroundStyle(Theme.dim)
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading).overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line) }
    }

    private func slice(_ l: Look, _ i: Int) -> [DraftPhoto] {
        let start = l.posts.prefix(i).reduce(0) { $0 + $1.photos }
        return Array(draft.photos.dropFirst(start).prefix(l.posts[i].photos))
    }
    private func note(_ l: Look) -> String {
        if !l.whole { return "Too long for a thread, so it opens there and links here." }
        return l.posts.count > 1 ? "Goes out as a thread of \(l.posts.count)." : "Goes out as one post."
    }
}

struct LookSheet: View {
    var draft: Draft
    var looks: [String: Look]
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ScrollView { LookView(draft: draft, looks: looks).padding(20) }
                .background(Theme.bg).navigationTitle("How It’ll Look")
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
    }
}

/// Up to four photos, the first one biggest.
struct Mosaic: View {
    var photos: [DraftPhoto]
    var draft: String
    @Environment(Library.self) private var library
    var body: some View {
        if let first = photos.first {
            Color.clear.aspectRatio(photos.count == 1 ? min(1.8, max(0.75, CGFloat(max(first.w, 1)) / CGFloat(max(first.h, 1)))) : 1.34, contentMode: .fit)
                .overlay {
                    HStack(spacing: 4) {
                        cell(first).frame(maxWidth: .infinity).layoutPriority(1)
                        if photos.count > 1 {
                            VStack(spacing: 4) { ForEach(Array(photos.dropFirst().prefix(3).enumerated()), id: \.element.id) { i, p in
                                cell(p).overlay { if i == 2 && photos.count > 4 { ZStack { Color.black.opacity(0.55); Text("+\(photos.count - 4)").font(.text(20, .bold)).foregroundStyle(Theme.ink) } } }
                            } }
                            .frame(maxWidth: photos.count == 2 ? .infinity : nil).containerRelativeFrameIfNeeded(photos.count > 2)
                        }
                    }
                }
                .clipShape(.rect(cornerRadius: 12))
        }
    }
    private func cell(_ p: DraftPhoto) -> some View { Picture(url: p.remote.map { API.url($0.small) } ?? library.files.photo(draft, p.id, small: true), alt: p.alt) }
}

private extension View {
    /// The narrow column is about a third as wide as the big photo.
    @ViewBuilder func containerRelativeFrameIfNeeded(_ narrow: Bool) -> some View { if narrow { frame(width: 104) } else { self } }
}
