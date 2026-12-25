import Foundation

struct DraftPhoto: Codable, Hashable, Identifiable, Sendable {
    var id = UUID().uuidString
    var w: Int
    var h: Int
    var alt = ""
    /// Set once the photo is on the site, so a retry never uploads it twice.
    var remote: Photo?
}

/// Something being written. It lives on this device until the site has it.
struct Draft: Codable, Hashable, Identifiable, Sendable {
    enum Goal: String, Codable, Sendable { case save, publish }

    var id = UUID().uuidString.lowercased()
    var title = ""
    var body = ""
    var label = ""
    var photos: [DraftPhoto] = []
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
        services = Set(p.crosspost.compactMap(Service.init(rawValue:)))
        onSite = true
        live = !p.isDraft
    }

    var isEmpty: Bool {
        photos.isEmpty && title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    /// The first words, for lists.
    var name: String {
        let t = title.isEmpty ? Markup.plain(body) : title
        let first = t.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").first.map(String.init) ?? ""
        return first.isEmpty ? (photos.count == 1 ? "1 Photo" : photos.isEmpty ? "New Post" : "\(photos.count) Photos") : first
    }

    func input(_ goal: Goal) -> PostInput {
        PostInput(
            id: id, title: title, label: photos.isEmpty ? "" : label, body: body,
            photos: photos.compactMap { p in p.remote.map { var r = $0; r.alt = p.alt; return r } },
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
}
