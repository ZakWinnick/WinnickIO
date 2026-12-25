import Foundation

struct DraftPhoto: Codable, Hashable, Identifiable, Sendable {
    var id = UUID().uuidString
    var w: Int
    var h: Int
    var alt = ""
    /// Set once the photo is on the site, so a retry never uploads it twice.
    var remote: Photo?
}

struct DraftClip: Codable, Hashable, Identifiable, Sendable {
    var id = UUID().uuidString
    var type: Clip.Kind
    var w = 0
    var h = 0
    var seconds = 0
    var bytes = 0
    var alt = ""
    /// The still, once it's on the site.
    var poster: String?
    /// Set once all of it is on the site.
    var remote: Clip?
}

/// Something being written. It lives on this device until the site has it.
struct Draft: Codable, Hashable, Identifiable, Sendable {
    enum Goal: String, Codable, Sendable { case save, publish }

    var id = UUID().uuidString.lowercased()
    var title = ""
    var body = ""
    var label = ""
    var photos: [DraftPhoto] = []
    /// Missing from drafts saved by version 1.0.
    private var clipList: [DraftClip]?
    var clips: [DraftClip] { get { clipList ?? [] } set { clipList = newValue } }
    var services: Set<Service> = []
    var edited = Date()
    /// The site already has a copy, so changes are sent as an update.
    var onSite = false
    /// It's an edit to something already published.
    var live = false
    /// What to do as soon as there's a connection. Nil while it's still being written.
    var goal: Goal?
    var problem: String?

    init(services: Set<Service> = []) { self.services = services }

    init(editing p: Post) {
        id = p.id
        title = p.title
        body = p.body
        label = p.label ?? ""
        photos = p.photos.map { DraftPhoto(w: $0.w, h: $0.h, alt: $0.alt, remote: $0) }
        clips = p.clips.map { DraftClip(type: $0.type, w: $0.w, h: $0.h, seconds: $0.seconds, bytes: $0.bytes, alt: $0.alt, poster: $0.poster, remote: $0) }
        services = Set(p.crosspost.compactMap(Service.init(rawValue:)))
        onSite = true
        live = !p.isDraft
    }

    var isEmpty: Bool {
        photos.isEmpty && clips.isEmpty && title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    /// The first words, for lists.
    var name: String {
        let t = title.isEmpty ? Markup.plain(body) : title
        let first = t.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").first.map(String.init) ?? ""
        if !first.isEmpty { return first }
        if !photos.isEmpty { return photos.count == 1 ? "1 Photo" : "\(photos.count) Photos" }
        return clips.contains { $0.type == .video } ? "Video" : clips.isEmpty ? "New Post" : "Audio"
    }

    func input(_ goal: Goal) -> PostInput {
        PostInput(
            id: id, title: title, label: photos.isEmpty ? "" : label, body: body,
            photos: photos.compactMap { p in p.remote.map { var r = $0; r.alt = p.alt; return r } },
            clips: clips.compactMap { c in c.remote.map { var r = $0; r.alt = c.alt; r.poster = c.poster; r.w = c.w; r.h = c.h; r.seconds = c.seconds; return r } },
            crosspost: Service.allCases.filter(services.contains).map(\.rawValue),
            status: live || goal == .publish ? "published" : "draft"
        )
    }
}

/// Drafts on disk: one folder each, with its photos. The share sheet and the app use the same place.
struct DraftFiles: Sendable {
    // Spelled the way it is registered with Apple. Changing it would strand what is saved on each device.
    static let group = "group.roup.io.winnick.app"
    var root: URL

    init(root: URL? = nil) {
        let base = root ?? Self.shared
        self.root = base.appending(path: "Drafts", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: self.root, withIntermediateDirectories: true)
    }

    static var shared: URL {
        #if os(iOS)
        if let u = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) { return u }
        #endif
        return URL.applicationSupportDirectory.appending(path: "winnick.io", directoryHint: .isDirectory)
    }

    private func folder(_ id: String) -> URL { root.appending(path: id, directoryHint: .isDirectory) }
    func photo(_ draft: String, _ photo: String, small: Bool = false) -> URL { folder(draft).appending(path: photo + (small ? "-s.jpg" : ".jpg")) }

    func clip(_ draft: String, _ c: DraftClip) -> URL { folder(draft).appending(path: c.id + (c.type == .video ? ".mp4" : ".m4a")) }
    func progress(_ draft: String, _ clip: String) -> URL { folder(draft).appending(path: clip + ".upload.json") }
    func slice(_ draft: String, _ clip: String, _ n: Int) -> URL { folder(draft).appending(path: "\(clip).part\(n)") }

    func all() -> [Draft] {
        let ids = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return ids.compactMap(load).sorted { $0.edited > $1.edited }
    }
    func load(_ id: String) -> Draft? {
        (try? Data(contentsOf: folder(id).appending(path: "draft.json"))).flatMap { try? API.decoder.decode(Draft.self, from: $0) }
    }
    func save(_ d: Draft) throws {
        try FileManager.default.createDirectory(at: folder(d.id), withIntermediateDirectories: true)
        try API.encoder.encode(d).write(to: folder(d.id).appending(path: "draft.json"), options: .atomic)
    }
    func delete(_ id: String) { try? FileManager.default.removeItem(at: folder(id)) }

    func add(_ p: Prepared, to draft: String) throws -> DraftPhoto {
        try FileManager.default.createDirectory(at: folder(draft), withIntermediateDirectories: true)
        let d = DraftPhoto(w: p.w, h: p.h)
        try p.full.write(to: photo(draft, d.id), options: .atomic)
        try p.small.write(to: photo(draft, d.id, small: true), options: .atomic)
        return d
    }

    func add(_ p: PreparedClip, to draft: String) throws -> DraftClip {
        try FileManager.default.createDirectory(at: folder(draft), withIntermediateDirectories: true)
        let c = DraftClip(type: p.type, w: p.w, h: p.h, seconds: p.seconds, bytes: p.bytes)
        try FileManager.default.moveItem(at: p.file, to: clip(draft, c))
        if let s = p.poster {
            try s.full.write(to: photo(draft, c.id), options: .atomic)
            try s.small.write(to: photo(draft, c.id, small: true), options: .atomic)
        }
        return c
    }
}
