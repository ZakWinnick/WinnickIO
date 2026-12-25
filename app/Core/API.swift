import Foundation

enum APIError: LocalizedError, Equatable {
    case signedOut, offline, server(Int, String)

    var errorDescription: String? {
        switch self {
        case .signedOut: "This device isn’t connected any more. Connect it again."
        case .offline: "You’re offline. It’ll go out when you’re back."
        case .server(_, let message): message
        }
    }
}

struct API: Sendable {
    static let site = URL(string: "https://winnick.io")!
    var token: String
    var session: URLSession = .shared

    /// Photo addresses from the site are relative.
    static func url(_ path: String) -> URL { URL(string: path, relativeTo: site)!.absoluteURL }

    private struct Problem: Decodable { var error: String }
    private struct List: Decodable { var posts: [Post] }
    private struct Empty: Codable {}

    func posts(drafts: Bool = false, limit: Int = 25, offset: Int = 0) async throws -> [Post] {
        let r: List = try await call("GET", "posts", query: ["status": drafts ? "draft" : "published", "limit": "\(limit)", "offset": "\(offset)"])
        return r.posts
    }
    func post(_ id: String) async throws -> Post { try await call("GET", "posts/\(id)") }
    func create(_ p: PostInput) async throws -> Post { try await call("POST", "posts", json: p) }
    func update(_ id: String, _ p: PostInput) async throws -> Post { try await call("PATCH", "posts/\(id)", json: p) }
    func delete(_ id: String) async throws { let _: Empty = try await call("DELETE", "posts/\(id)") }
    func crosspost(_ id: String, _ services: [Service]) async throws -> Post { try await call("POST", "posts/\(id)/crosspost", json: ["services": services.map(\.rawValue)]) }
    func accounts() async throws -> Accounts { try await call("GET", "accounts") }
    func preview(_ p: PostInput) async throws -> [String: Look] { try await call("POST", "preview", json: p) }

    func upload(full: Data, small: Data, w: Int, h: Int) async throws -> Photo {
        let boundary = "wio-" + UUID().uuidString
        var d = Data()
        func add(_ s: String) { d.append(Data(s.utf8)) }
        for (name, bytes) in [("full", full), ("small", small)] {
            add("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"; filename=\"photo.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n")
            d.append(bytes)
            add("\r\n")
        }
        for (name, n) in [("w", w), ("h", h)] { add("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(n)\r\n") }
        add("--\(boundary)--\r\n")
        return try await send(request("POST", "media", type: "multipart/form-data; boundary=\(boundary)", body: d, timeout: 180))
    }

    private func request(_ method: String, _ path: String, query: [String: String] = [:], type: String? = nil, body: Data? = nil, timeout: TimeInterval = 30) -> URLRequest {
        var url = Self.site.appending(path: "api/" + path)
        if !query.isEmpty { url.append(queryItems: query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }) }
        var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        r.httpMethod = method
        r.httpBody = body
        r.httpShouldHandleCookies = false
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let type { r.setValue(type, forHTTPHeaderField: "Content-Type") }
        return r
    }

    private func call<T: Decodable>(_ method: String, _ path: String, query: [String: String] = [:]) async throws -> T {
        try await send(request(method, path, query: query))
    }
    private func call<T: Decodable, B: Encodable>(_ method: String, _ path: String, json: B) async throws -> T {
        try await send(request(method, path, type: "application/json", body: JSONEncoder().encode(json)))
    }

    private func send<T: Decodable>(_ r: URLRequest) async throws -> T {
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: r) } catch let e as URLError {
            switch e.code {
            case .cancelled: throw CancellationError()
            case .notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff: throw APIError.offline
            default: throw APIError.server(0, e.localizedDescription)
            }
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw APIError.signedOut }
        guard (200..<300).contains(status) else {
            throw APIError.server(status, (try? JSONDecoder().decode(Problem.self, from: data))?.error ?? "winnick.io had a problem (\(status)). Try again.")
        }
        return try Self.decoder.decode(T.self, from: data)
    }

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { c in
            let s = try c.singleValueContainer().decode(String.self)
            if let t = try? Date(s, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return t }
            return try Date(s, strategy: .iso8601)
        }
        return d
    }()
    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .custom { date, c in
            var box = c.singleValueContainer()
            try box.encode(date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
        }
        return e
    }()
}
