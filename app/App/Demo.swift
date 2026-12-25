import Foundation

/// Sample content for screenshots: launch with "-demo posts", "new", "post", "preview" or "connect". Debug builds only.
enum Demo {
    #if DEBUG
    static var screen: String? { UserDefaults.standard.string(forKey: "demo") }
    static var isOn: Bool { screen != nil }

    @MainActor static func library(_ screen: String) -> Library {
        let l = Library(files: DraftFiles(root: URL.temporaryDirectory.appending(path: UUID().uuidString)), token: nil)
        guard screen != "connect" else { return l }
        func pic(_ n: String, _ alt: String, _ w: Int = 2000, _ h: Int = 1500) -> Photo { Photo(src: "/uploads/\(n).jpg", small: "/uploads/\(n)-s.jpg", w: w, h: h, alt: alt) }
        func post(_ id: String, _ day: String, _ body: String, _ photos: [Photo], title: String = "", to: [Crosspost] = []) -> Post {
            Post(id: id, title: title, label: nil, body: body, photos: photos, tags: [], status: "published", crosspost: to.map(\.service), publishedAt: try! Date(day + "T20:00:00Z", strategy: .iso8601), updatedAt: .now, url: API.site, crossposts: to)
        }
        let pacifica = [pic("2025/9ce6c78eb3", "A sea stack off Pacifica", 1800, 1350), pic("2025/bb8adcbbed", "The beach and bluffs at Pacifica", 1800, 1350), pic("2025/3d57c25209", "", 1800, 1350)]
        let words = "Hung out in Pacifica for National Public Lands Day, doing a habitat restoration with the [Bay Area Rivian Club](https://bayarearivianclub.com) and the [Pacific Beach Coalition](https://pacificbeachcoalition.org)."
        var d = Draft(services: [.bluesky, .mastodon])
        d.body = words
        d.label = "Pacifica"
        d.photos = pacifica.map { DraftPhoto(w: $0.w, h: $0.h, alt: $0.alt, remote: $0) }
        let sent = [Crosspost(service: "bluesky", status: "sent", url: "https://bsky.app"), Crosspost(service: "mastodon", status: "failed", error: "Couldn’t connect. Trying again soon.")]
        l.fill(posts: [
            post("ig-1", "2026-12-10", "It was a good dAIy…", [pic("2026/ig-18105266117425529", "Rivian Autonomy and AI Day badge"), pic("2026/ig-18105471137386472", "The crowd in front of the stage"), pic("2026/ig-17996362269115538", "Ice cream under the redwoods")]),
            post("ig-2", "2026-11-28", "Despite all the earthquakes today, it’s a gorgeous night in The Valley…", [pic("2026/ig-17935801863167767", "Red Rivian R1T in a driveway at sunset", 2000, 1521)]),
            post("sample-3", "2026-09-10", "I swear. I’m actually working.", [pic("2026/ig-18079230227686845", "Red Rivian R1T beside a gas station canopy")], to: sent),
            post("sample-4", "2026-06-21", "Every Father’s Day, I post something about my dad. This year, I’m letting him do the talking.", [], title: "The Man Who Helped Build the Studio Tour: My Dad, in His Own Words"),
            post("ig-5", "2026-06-19", "New windshield, courtesy of [@nexautous](https://www.instagram.com/nexautous/)! Special shoutout to Keith and Tyler!", [pic("2026/ig-17884907439603388", "Red Rivian R1T outside Nex Automotive")]),
        ], drafts: [d], accounts: Accounts(bluesky: .init(connected: true, handle: "winnick.io"), mastodon: .init(connected: true, handle: "zakwinnick@mastodon.social")))
        Navigator.shared.open = switch screen { case "new", "preview": .draft(d.id); case "post": .post("sample-3"); default: nil }
        return l
    }
    static let looks: [String: Look] = {
        let t = "Hung out in Pacifica for National Public Lands Day, doing a habitat restoration with the Bay Area Rivian Club and the Pacific Beach Coalition."
        return ["bluesky": Look(posts: [.init(text: t, count: 140, photos: 3)], whole: true, limit: 300), "mastodon": Look(posts: [.init(text: t.replacingOccurrences(of: "Club", with: "Club (https://bayarearivianclub.com/)"), count: 196, photos: 3)], whole: true, limit: 500)]
    }()
    #else
    static let isOn = false
    #endif
}
