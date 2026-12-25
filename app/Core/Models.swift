import Foundation

enum Service: String, Codable, CaseIterable, Identifiable, Hashable, Sendable {
    case bluesky, mastodon
    var id: String { rawValue }
    var name: String { self == .bluesky ? "Bluesky" : "Mastodon" }
}

struct Photo: Codable, Hashable, Sendable {
    var src: String
    var small: String
    var w: Int = 0
    var h: Int = 0
    var alt: String = ""
    var gallery: Bool?
}

extension Photo {
    // A fresh upload comes back with no description, and old photos may have no size.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        src = try c.decode(String.self, forKey: .src)
        small = try c.decodeIfPresent(String.self, forKey: .small) ?? src
        w = try c.decodeIfPresent(Int.self, forKey: .w) ?? 0
        h = try c.decodeIfPresent(Int.self, forKey: .h) ?? 0
        alt = try c.decodeIfPresent(String.self, forKey: .alt) ?? ""
        gallery = try c.decodeIfPresent(Bool.self, forKey: .gallery)
    }
}

struct Crosspost: Codable, Hashable, Sendable {
    var service: String
    var status: String
    var url: String?
    var error: String?
}

struct Post: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var label: String?
    var body: String
    var photos: [Photo]
    var tags: [String]
    var status: String
    var crosspost: [String]
    var publishedAt: Date
    var updatedAt: Date
    var url: URL
    var crossposts: [Crosspost]

    enum CodingKeys: String, CodingKey {
        case id, title, label, body, photos, tags, status, crosspost, url, crossposts
        case publishedAt = "published_at", updatedAt = "updated_at"
    }

    var isDraft: Bool { status == "draft" }
    var fromInstagram: Bool { id.hasPrefix("ig-") }
    /// The words, without Markdown marks or old HTML.
    var plainText: String { Markup.plain(body) }
    var sentServices: [Service] { crossposts.filter { $0.status == "sent" }.compactMap { Service(rawValue: $0.service) } }

    /// Where a copy stands. Nil when this post was never meant to go there.
    func delivery(to service: Service) -> Delivery? {
        guard let c = crossposts.first(where: { $0.service == service.rawValue }) else {
            return crosspost.contains(service.rawValue) ? .sending : nil
        }
        switch c.status {
        case "sent": return .sent(c.url.flatMap(URL.init(string:)))
        case "failed": return .failed(c.error ?? "It didn’t go through.")
        case "held": return .failed(c.error ?? "Nothing is sent from the test site.")
        default: return .sending
        }
    }

    var isSending: Bool { !isDraft && Service.allCases.contains { delivery(to: $0) == .sending } }
}

enum Delivery: Hashable, Sendable {
    case sending, sent(URL?), failed(String)
}

struct PostInput: Codable, Equatable, Sendable {
    var id: String?
    var title: String
    var label: String
    var body: String
    var photos: [Photo]
    var crosspost: [String]
    var status: String

    /// True when the site's copy already says the same thing.
    func matches(_ p: Post) -> Bool {
        func t(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
        return p.status == status && p.title == t(title) && p.body == t(body) && (p.label ?? "") == t(label)
            && p.photos.map(\.src) == photos.map(\.src) && p.photos.map(\.alt) == photos.map(\.alt) && Set(p.crosspost) == Set(crosspost)
    }
}

struct Look: Codable, Hashable, Sendable {
    struct Part: Codable, Hashable, Sendable { var text: String; var count: Int; var photos: Int }
    var posts: [Part]
    var whole: Bool
    var limit: Int

    var summary: String {
        if !whole { return "Opening and a Link" }
        if posts.count > 1 { return "Thread of \(posts.count)" }
        return "\(posts.first?.count ?? 0) of \(limit)"
    }
}

struct Account: Codable, Hashable, Sendable { var connected: Bool; var handle: String? }
struct Accounts: Codable, Hashable, Sendable {
    var bluesky: Account
    var mastodon: Account
    subscript(_ s: Service) -> Account { s == .bluesky ? bluesky : mastodon }
}

enum Markup {
    /// Posts from the old site are stored as HTML. This turns the few tags they use into Markdown.
    static func markdown(_ body: String) -> String {
        guard body.range(of: "</?(p|br|a|em|strong|figure|ul|li)\\b", options: .regularExpression) != nil else { return body }
        var s = body
        for (pattern, with) in [
            ("<figure[\\s\\S]*?</figure>", ""), ("<a [^>]*href=\"([^\"]*)\"[^>]*>([\\s\\S]*?)</a>", "[$2]($1)"),
            ("</?(em|i)>", "*"), ("</?(strong|b)>", "**"), ("<br\\s*/?>", "\n"), ("<li>", "• "), ("</li>", "\n"), ("</(p|ul|ol|h\\d|blockquote)>", "\n\n"), ("<[^>]+>", ""),
        ] { s = s.replacingOccurrences(of: pattern, with: with, options: .regularExpression) }
        for (a, b) in [("&quot;", "\""), ("&#39;", "'"), ("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&amp;", "&")] { s = s.replacingOccurrences(of: a, with: b) }
        s = s.replacingOccurrences(of: "[ \\t]*\\n[ \\t]*", with: "\n", options: .regularExpression)
        s = s.replacingOccurrences(of: "\\n{3,}", with: "\n\n", options: .regularExpression)
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func rich(_ body: String) -> AttributedString {
        let md = markdown(body)
        return (try? AttributedString(markdown: md, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible))) ?? AttributedString(md)
    }

    static func plain(_ body: String) -> String { String(rich(body).characters) }

    /// Wraps the chosen words, or drops the marks at the cursor. Returns the new text and where the cursor goes.
    static func wrap(_ text: String, _ range: Range<String.Index>, _ before: String, _ after: String) -> (String, String.Index) {
        let chosen = String(text[range])
        var out = text
        out.replaceSubrange(range, with: before + chosen + after)
        let start = text.distance(from: text.startIndex, to: range.lowerBound)
        let offset = chosen.isEmpty ? start + before.count : start + before.count + chosen.count + after.count
        return (out, out.index(out.startIndex, offsetBy: offset))
    }
}
