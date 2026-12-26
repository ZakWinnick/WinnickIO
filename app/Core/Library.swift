import Foundation
import Network
import Observation

/// Everything the app knows: what's on the site, what's being written, and what's waiting to go out.
@MainActor @Observable final class Library {
    private(set) var token: String?
    private(set) var posts: [Post] = []
    private(set) var siteDrafts: [Post] = []
    private(set) var drafts: [Draft] = []
    private(set) var accounts: Accounts?
    private(set) var sending: Set<String> = []
    private(set) var hasOlder = false
    private(set) var isLoading = false
    var problem: String?
    /// How much of a post's video and audio has gone up, from 0 to 1.
    private(set) var progress: [String: Double] = [:]

    @ObservationIgnored let files: DraftFiles
    @ObservationIgnored var session: URLSession = .shared
    @ObservationIgnored let uploads: Uploads
    @ObservationIgnored private let monitor = NWPathMonitor()
    @ObservationIgnored private var saves: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private let settings = UserDefaults(suiteName: DraftFiles.group) ?? .standard
    @ObservationIgnored private let page = 25

    init(files: DraftFiles = DraftFiles(), token: String? = TokenStore.read(), uploads: Uploads? = nil) {
        self.files = files
        self.uploads = uploads ?? Uploads(files: files)
        self.token = token
        drafts = files.all()
        if token != nil, let d = try? Data(contentsOf: cache), let p = try? API.decoder.decode([Post].self, from: d) { posts = p }
    }

    private var api: API? { token.map { API(token: $0, session: session) } }
    private var cache: URL { files.root.deletingLastPathComponent().appending(path: "posts.json") }

    // MARK: Connecting

    func connect(_ token: String) {
        self.token = token
        TokenStore.write(token)
        Task { await refresh() }
    }

    func disconnect() {
        token = nil
        TokenStore.write(nil)
        posts = []; siteDrafts = []; accounts = nil
        try? FileManager.default.removeItem(at: cache)
    }

    /// Sends whatever is waiting each time the connection comes back.
    func watchConnection() {
        monitor.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in await self?.sendWaiting() }
        }
        monitor.start(queue: .global(qos: .utility))
    }

    // MARK: Reading

    func refresh() async {
        guard let api, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        // The share sheet may have added drafts while the app was away.
        for d in files.all() where !drafts.contains(where: { $0.id == d.id }) { drafts.insert(d, at: 0) }
        do {
            async let live = api.posts(limit: page)
            async let unfinished = api.posts(drafts: true, limit: 50)
            async let who = api.accounts()
            let (p, d, a) = try await (live, unfinished, who)
            posts = p; siteDrafts = d; accounts = a
            hasOlder = p.count == page
            problem = nil
            store()
        } catch { report(error) }
        await sendWaiting()
    }

    func loadOlder() async {
        guard let api, hasOlder, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let more = try await api.posts(limit: page, offset: posts.count)
            posts += more.filter { m in !posts.contains { $0.id == m.id } }
            hasOlder = more.count == page
        } catch { report(error) }
    }

    func post(_ id: String) -> Post? { posts.first { $0.id == id } ?? siteDrafts.first { $0.id == id } }

    /// Follows a new post until every copy has gone out or failed.
    func follow(_ id: String) async {
        for _ in 0..<40 {
            guard let api, let p = post(id), p.isSending else { return }
            try? await Task.sleep(for: .seconds(2))
            if Task.isCancelled { return }
            if let fresh = try? await api.post(id) { put(fresh) }
        }
    }

    func looks(_ d: Draft) async -> [String: Look]? {
        guard let api, !d.isEmpty else { return nil }
        // Photos still on this device count too, so the split across posts is right.
        var input = d.input(.publish)
        input.clips = d.clips.map { Clip(type: $0.type, src: $0.remote?.src ?? "", w: $0.w, h: $0.h, seconds: $0.seconds, bytes: $0.bytes) }
        input.photos = d.photos.map { $0.remote ?? Photo(src: "/uploads/x.jpg", small: "/uploads/x.jpg", w: $0.w, h: $0.h) }
        return try? await api.preview(input)
    }

    // MARK: Writing

    /// A network added since the last choice starts on. Version 1.1 knew two and didn't say so.
    static func usual(kept: [String]?, known: [String]?) -> Set<Service> {
        guard let kept else { return Set(Service.allCases) }
        return Set(Service.allCases.filter { kept.contains($0.rawValue) || !(known ?? ["bluesky", "mastodon"]).contains($0.rawValue) })
    }

    var usualServices: Set<Service> {
        get {
            Self.usual(kept: settings.stringArray(forKey: "services"), known: settings.stringArray(forKey: "services-known"))
        }
        set {
            settings.set(newValue.map(\.rawValue), forKey: "services")
            settings.set(Service.allCases.map(\.rawValue), forKey: "services-known")
        }
    }

    func draft(_ id: String) -> Draft? { drafts.first { $0.id == id } }

    @discardableResult func newDraft(body: String = "") -> Draft {
        var d = Draft(services: usualServices)
        d.body = body
        drafts.insert(d, at: 0)
        return d
    }

    /// Opens something from the site for editing. Changes stay on this device until they're sent.
    @discardableResult func edit(_ p: Post) -> Draft {
        if let d = draft(p.id) { return d }
        let d = Draft(editing: p)
        drafts.insert(d, at: 0)
        return d
    }

    func change(_ id: String, _ edit: (inout Draft) -> Void) {
        guard let i = drafts.firstIndex(where: { $0.id == id }) else { return }
        var d = drafts[i]
        edit(&d)
        guard d != drafts[i] else { return }
        d.edited = Date()
        d.problem = nil
        drafts[i] = d
        // Typing is saved a moment after it stops.
        saves[id]?.cancel()
        saves[id] = Task { [files] in
            try? await Task.sleep(for: .milliseconds(400))
            if !Task.isCancelled { try? files.save(d) }
        }
    }

    /// Changes the app makes itself, saved at once and without touching the edit time.
    private func set(_ id: String, _ edit: (inout Draft) -> Void) {
        guard let i = drafts.firstIndex(where: { $0.id == id }) else { return }
        edit(&drafts[i])
        saves[id]?.cancel()
        try? files.save(drafts[i])
    }

    func add(_ sources: [PhotoSource], to id: String) async {
        for s in sources {
            do {
                let ready = try await Task.detached(priority: .userInitiated) { try await s.prepare() }.value
                guard draft(id) != nil else { return }
                switch ready {
                case .photo(let r): let p = try files.add(r, to: id); change(id) { $0.photos.append(p) }
                case .clip(let r): let c = try files.add(r, to: id); change(id) { $0.clips.append(c) }
                }
            } catch is CancellationError {} catch { problem = error.localizedDescription }
        }
    }

    /// Leaves the page: an empty draft goes away, an unchanged one is dropped, anything else is saved to the site.
    func close(_ id: String) {
        guard let d = draft(id), d.goal == nil else { return }
        if d.isEmpty && !d.onSite { return discard(id) }
        if let p = post(id), d.photos.allSatisfy({ $0.remote != nil }), d.clips.allSatisfy({ $0.remote != nil }), d.input(.save).matches(p) { return discard(id) }
        if d.live { return set(id) { _ in } } // Edits to a live post wait for Update.
        set(id) { $0.goal = .save }
        Task { await send(id) }
    }

    func publish(_ id: String) {
        guard let d = draft(id), !d.isEmpty else { return }
        if !d.live { usualServices = d.services }
        set(id) { $0.goal = .publish; $0.problem = nil }
        Task { await send(id) }
    }

    /// Back to writing after something went wrong.
    func resume(_ id: String) { set(id) { $0.goal = nil; $0.problem = nil } }

    /// Where to play a clip from: this device, or the site.
    func address(_ c: DraftClip, in draft: String) -> URL { c.remote.map { API.url($0.src) } ?? files.clip(draft, c) }
    func still(_ c: DraftClip, in draft: String) -> URL? {
        guard c.type == .video else { return nil }
        return c.remote?.smallPoster.map(API.url) ?? files.photo(draft, c.id, small: true)
    }

    func discard(_ id: String) {
        saves[id]?.cancel()
        if draft(id)?.clips.contains(where: { $0.remote == nil }) == true { uploads.cancel(id) }
        drafts.removeAll { $0.id == id }
        files.delete(id)
    }

    func delete(_ p: Post) async -> Bool {
        guard let api else { return false }
        do { try await api.delete(p.id) } catch APIError.server(404, _) {} catch { report(error); return false }
        discard(p.id)
        posts.removeAll { $0.id == p.id }
        siteDrafts.removeAll { $0.id == p.id }
        store()
        return true
    }

    func resend(_ p: Post, to s: Service) async {
        guard let api else { return }
        do { put(try await api.crosspost(p.id, [s])) } catch { report(error) }
    }

    // MARK: Sending

    func sendWaiting() async {
        for d in drafts where d.goal != nil && d.problem == nil { await send(d.id) }
    }

    func send(_ id: String) async {
        guard let api, !sending.contains(id), let start = draft(id), let goal = start.goal else { return }
        sending.insert(id)
        defer { sending.remove(id) }
        do {
            for p in start.photos where p.remote == nil {
                let full = try Data(contentsOf: files.photo(id, p.id)), small = try Data(contentsOf: files.photo(id, p.id, small: true))
                let r = try await api.upload(full: full, small: small, w: p.w, h: p.h)
                set(id) { d in if let i = d.photos.firstIndex(where: { $0.id == p.id }) { d.photos[i].remote = r } }
            }
            try await sendClips(start, api)
            guard let d = draft(id), d.goal == goal else { return }
            let input = d.input(goal)
            var post: Post
            if d.onSite {
                do { post = try await api.update(id, input) } catch APIError.server(404, _) where !d.live { post = try await api.create(input) }
            } else {
                // The id is ours, so if an earlier try got through this returns that copy instead of a second one.
                post = try await api.create(input)
                if !input.matches(post) { post = try await api.update(id, input) }
            }
            put(post)
            if let now = draft(id), now.edited == d.edited, now.goal == goal { discard(id) } else { set(id) { $0.onSite = true; $0.live = !post.isDraft } }
        } catch is CancellationError {
        } catch APIError.offline {
            // Stays in line. The connection watcher or the next launch sends it.
        } catch {
            set(id) { $0.problem = error.localizedDescription }
            if error as? APIError == .signedOut { report(error) }
        }
    }

    private func sendClips(_ start: Draft, _ api: API) async throws {
        let id = start.id, todo = start.clips.filter { $0.remote == nil }
        guard !todo.isEmpty else { return }
        defer { progress[id] = nil }
        let total = Double(max(1, todo.reduce(0) { $0 + $1.bytes }))
        var before = 0.0
        for c in todo {
            guard let now = draft(id), now.goal != nil else { return } // Back to writing.
            guard now.clips.contains(where: { $0.id == c.id }) else { continue }
            func keep(_ edit: (inout DraftClip) -> Void) { set(id) { d in if let i = d.clips.firstIndex(where: { $0.id == c.id }) { edit(&d.clips[i]) } } }
            if c.type == .video, c.poster == nil {
                let full = try Data(contentsOf: files.photo(id, c.id)), small = try Data(contentsOf: files.photo(id, c.id, small: true))
                let p = try await api.upload(full: full, small: small, w: c.w, h: c.h)
                keep { $0.poster = p.src }
            }
            let share = Double(c.bytes), base = before
            let r = try await uploads.send(id, c, api) { [weak self] part in
                Task { @MainActor in if self?.sending.contains(id) == true { self?.progress[id] = min(1, (base + part * share) / total) } }
            }
            keep { $0.remote = r }
            before += share
        }
    }

    /// The system wakes the app when a closed app's uploads are done. There's half a minute to publish what they were for.
    func finishInBackground() async {
        await sendWaiting()
        for _ in 0..<50 where !sending.isEmpty { try? await Task.sleep(for: .milliseconds(500)) }
    }

    private func put(_ p: Post) {
        func place(_ list: inout [Post], _ here: Bool) {
            if let i = list.firstIndex(where: { $0.id == p.id }) { if here { list[i] = p } else { list.remove(at: i) } }
            else if here { list.insert(p, at: list.firstIndex { $0.publishedAt < p.publishedAt } ?? list.endIndex) }
        }
        place(&posts, !p.isDraft)
        place(&siteDrafts, p.isDraft)
        store()
    }

    private func store() {
        if let d = try? API.encoder.encode(Array(posts.prefix(page))) { try? d.write(to: cache, options: .atomic) }
    }

    private func report(_ error: Error) {
        if error is CancellationError { return }
        if error as? APIError == .signedOut { disconnect() }
        if error as? APIError == .offline { problem = posts.isEmpty ? "You’re offline." : nil; return }
        problem = error.localizedDescription
    }

    #if DEBUG
    /// Fills the app with sample content for screenshots. Nothing is sent.
    func fill(posts: [Post], drafts: [Draft], accounts: Accounts) {
        self.posts = posts; self.drafts = drafts; self.accounts = accounts; token = "demo"; hasOlder = false
    }
    #endif
}
