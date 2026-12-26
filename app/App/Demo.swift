import Foundation

/// Sample content for screenshots: launch with "-demo posts", "blank", "new", "post", "preview", "clips", "clip", "record", "tour" or "connect". Debug builds only.
enum Demo {
    #if DEBUG
    static var screen: String? { UserDefaults.standard.string(forKey: "demo") }
    static var isOn: Bool { screen != nil }

    @MainActor static func library(_ screen: String) -> Library {
        let l = Library(files: DraftFiles(root: URL.temporaryDirectory.appending(path: UUID().uuidString)), token: nil)
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [NoLine.self]
        l.session = URLSession(configuration: c)
        guard screen != "connect" else { return l }
        func pic(_ n: String, _ alt: String, _ w: Int = 2000, _ h: Int = 1500) -> Photo { Photo(src: "/uploads/\(n).jpg", small: "/uploads/\(n)-s.jpg", w: w, h: h, alt: alt) }
        func post(_ id: String, _ day: String, _ body: String, _ photos: [Photo], title: String = "", to: [Crosspost] = []) -> Post {
            Post(id: id, title: title, label: nil, body: body, photos: photos, tags: [], status: "published", crosspost: to.map(\.service), publishedAt: try! Date(day + "T20:00:00Z", strategy: .iso8601), updatedAt: .now, url: API.site, crossposts: to)
        }
        let pacifica = [pic("2025/9ce6c78eb3", "A sea stack off Pacifica", 1800, 1350), pic("2025/bb8adcbbed", "The beach and bluffs at Pacifica", 1800, 1350), pic("2025/3d57c25209", "", 1800, 1350)]
        let words = "Hung out in Pacifica for National Public Lands Day, doing a habitat restoration with the [Bay Area Rivian Club](https://bayarearivianclub.com) and the [Pacific Beach Coalition](https://pacificbeachcoalition.org)."
        var d = Draft(services: [.bluesky, .mastodon, .x])
        d.body = words
        d.label = "Pacifica"
        d.photos = pacifica.map { DraftPhoto(w: $0.w, h: $0.h, alt: $0.alt, remote: $0) }
        let film = Clip(type: .video, src: "/uploads/2026/demo.mp4", poster: "/uploads/2026/ig-17935801863167767.jpg", w: 2000, h: 1521, seconds: 34, bytes: 24_000_000, alt: "Sunset behind the R1T")
        let voice = Clip(type: .audio, src: "/uploads/2026/demo.m4a", seconds: 42, bytes: 500_000, alt: "A note from the driveway")
        if screen == "clips" {
            d.body = "Gorgeous night in The Valley. Here’s the sunset, and what I was thinking about while I watched it."
            d.photos = []; d.label = ""
            d.clips = [film, voice].map { DraftClip(type: $0.type, w: $0.w, h: $0.h, seconds: $0.seconds, bytes: $0.bytes, alt: $0.alt, poster: $0.poster, remote: $0) }
        }
        if screen == "blank" { d = Draft(services: [.bluesky, .mastodon, .x]) }
        let sent = [Crosspost(service: "bluesky", status: "sent", url: "https://bsky.app"), Crosspost(service: "mastodon", status: "failed", error: "Couldn’t connect. Trying again soon.")]
        l.fill(posts: [
            post("ig-1", "2026-12-10", "It was a good dAIy…", [pic("2026/ig-18105266117425529", "Rivian Autonomy and AI Day badge"), pic("2026/ig-18105471137386472", "The crowd in front of the stage"), pic("2026/ig-17996362269115538", "Ice cream under the redwoods")]),
            post("ig-2", "2026-11-28", "Despite all the earthquakes today, it’s a gorgeous night in The Valley…", [pic("2026/ig-17935801863167767", "Red Rivian R1T in a driveway at sunset", 2000, 1521)]),
            post("sample-3", "2026-09-10", "I swear. I’m actually working.", [pic("2026/ig-18079230227686845", "Red Rivian R1T beside a gas station canopy")], to: sent),
            post("sample-4", "2026-06-21", "Every Father’s Day, I post something about my dad. This year, I’m letting him do the talking.", [], title: "The Man Who Helped Build the Studio Tour: My Dad, in His Own Words"),
            post("ig-5", "2026-06-19", "New windshield, courtesy of [@nexautous](https://www.instagram.com/nexautous/)! Special shoutout to Keith and Tyler!", [pic("2026/ig-17884907439603388", "Red Rivian R1T outside Nex Automotive")]),
            Post(id: "sample-6", title: "", label: nil, body: "The Valley, tonight.", photos: [], tags: [], status: "published", crosspost: [], publishedAt: try! Date("2026-06-10T20:00:00Z", strategy: .iso8601), updatedAt: .now, url: API.site, crossposts: [], clipList: [film, voice]),
        ], drafts: [d], accounts: Accounts(bluesky: .init(connected: true, handle: "winnick.io"), mastodon: .init(connected: true, handle: "zakwinnick@mastodon.social"), x: .init(connected: true, handle: "ZakWinnick")))
        Navigator.shared.open = switch screen { case "blank", "new", "preview", "clips", "record": .draft(d.id); case "clip": .post("sample-6"); case "post": .post("sample-3"); default: nil }
        return l
    }
    static let looks: [String: Look] = {
        if screen == "clips" {
            let t = "Gorgeous night in The Valley. Here’s the sunset, and what I was thinking about while I watched it."
            return ["bluesky": Look(posts: [.init(text: t + "\n\nListen: winnick.io/2026/12/25/gorgeous-night", count: 142, photos: 0, clip: 0)], whole: true, limit: 300, note: "Bluesky doesn’t take audio, so this links to winnick.io."), "mastodon": Look(posts: [.init(text: t, count: 97, photos: 0, clip: 0), .init(text: "", count: 0, photos: 0, clip: 1)], whole: true, limit: 500), "x": Look(posts: [.init(text: t + "\n\nListen: winnick.io/2026/12/25/gorgeous-night", count: 131, photos: 0, clip: 0)], whole: true, limit: 280, note: "X doesn’t take audio, so this links to winnick.io.")]
        }
        let t = "Hung out in Pacifica for National Public Lands Day, doing a habitat restoration with the Bay Area Rivian Club and the Pacific Beach Coalition."
        return ["bluesky": Look(posts: [.init(text: t, count: 140, photos: 3)], whole: true, limit: 300), "mastodon": Look(posts: [.init(text: t.replacingOccurrences(of: "Club", with: "Club (https://bayarearivianclub.com/)"), count: 196, photos: 3)], whole: true, limit: 500), "x": Look(posts: [.init(text: t, count: 140, photos: 3)], whole: true, limit: 280)]
    }()
    /// Opens every kind of page and leaves it again, three times over. Says so when it's done.
    @MainActor static func tour(_ l: Library) async {
        let nav = Navigator.shared
        func visit(_ name: String, _ item: Navigator.Item, _ during: () -> Void = {}) async {
            print("tour:", name)
            nav.open = item
            try? await Task.sleep(for: .seconds(1.2))
            during()
            try? await Task.sleep(for: .seconds(0.4))
            nav.open = nil
            try? await Task.sleep(for: .seconds(1))
        }
        for _ in 0..<3 {
            await visit("empty", .draft(l.newDraft().id))
            let words = l.newDraft().id
            await visit("words", .draft(words)) { l.change(words) { $0.body = "Hello there" } }
            for d in l.drafts where !d.isEmpty { await visit("draft", .draft(d.id)) }
            for p in l.posts { await visit("post " + p.id, .post(p.id)) }
        }
        try? Data("done".utf8).write(to: URL.documentsDirectory.appending(path: "tour.txt"))
        print("tour: done")
    }

    /// The sample app never talks to the real site.
    private final class NoLine: URLProtocol {
        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func startLoading() { client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet)) }
        override func stopLoading() {}
    }
    #else
    static let isOn = false
    #endif
}
