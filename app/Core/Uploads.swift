import Foundation

/// Sends video and audio in parts. In the app the system carries on when the app is closed, and a dropped connection only costs one part.
final class Uploads: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    static let id = "io.winnick.app.uploads"

    /// How far one file has come, kept next to it so any later try can continue.
    struct Progress: Codable, Sendable {
        var key: String
        var upload: String
        var part: Int
        var bytes: Int
        var etags: [String: String] = [:]
        var count: Int { max(1, (bytes + part - 1) / part) }
        var missing: [Int] { (1...count).filter { etags["\($0)"] == nil } }
        func size(_ n: Int) -> Int { min(part, bytes - (n - 1) * part) }
    }
    private struct Answer: Decodable { var etag: String }

    private let files: DraftFiles
    private let configuration: URLSessionConfiguration
    private let lock = NSLock()
    private var replies: [Int: Data] = [:]
    private var moving: [String: Int64] = [:]
    private var problems: [String: APIError] = [:]
    private lazy var session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)

    init(files: DraftFiles, configuration: URLSessionConfiguration = .default) {
        self.files = files
        self.configuration = configuration
        configuration.httpMaximumConnectionsPerHost = 3
        configuration.httpShouldSetCookies = false
        super.init()
    }
    static func background(_ files: DraftFiles) -> Uploads {
        let c = URLSessionConfiguration.background(withIdentifier: id)
        c.sessionSendsLaunchEvents = true
        #if os(iOS)
        c.sharedContainerIdentifier = DraftFiles.group
        #endif
        let u = Uploads(files: files, configuration: c)
        _ = u.session // Joins anything still running from last time.
        return u
    }

    /// Returns once the site has the whole file.
    func send(_ draft: String, _ clip: DraftClip, _ api: API, progress: @escaping @Sendable (Double) -> Void) async throws -> Clip {
        var restarts = 0
        while true {
            do {
                let p = try await parts(draft, clip, api, progress)
                let done = try await api.finish(p)
                try? FileManager.default.removeItem(at: files.progress(draft, clip.id))
                return done
            } catch APIError.server(410, _) where restarts < 2 {
                // The site forgot this upload, which it does after a week. Start over.
                restarts += 1
                try? FileManager.default.removeItem(at: files.progress(draft, clip.id))
            }
        }
    }

    func cancel(_ draft: String) {
        session.getAllTasks { tasks in for t in tasks where t.taskDescription?.hasPrefix(draft + "|") == true { t.cancel() } }
    }

    private func parts(_ draft: String, _ clip: DraftClip, _ api: API, _ report: @escaping @Sendable (Double) -> Void) async throws -> Progress {
        let name = "\(draft)|\(clip.id)", file = files.clip(draft, clip)
        if load(draft, clip.id) == nil {
            let bytes = PreparedClip.size(file)
            guard bytes > 0 else { throw APIError.server(0, "A file in this post is missing. Remove it and add it again.") }
            save(try await api.startClip(ext: file.pathExtension, bytes: bytes), draft, clip.id)
        }
        var tries: [Int: Int] = [:]
        while true {
            try Task.checkCancellation()
            guard let p = load(draft, clip.id) else { throw APIError.server(410, "") }
            let missing = p.missing
            let sending = lock.withLock { moving.filter { $0.key.hasPrefix(name + "|") && missing.contains(Int($0.key.split(separator: "|")[2]) ?? 0) }.values.reduce(0, +) }
            let there = (1...p.count).filter { !missing.contains($0) }.reduce(0) { $0 + p.size($1) }
            report(min(1, Double(there + Int(sending)) / Double(p.bytes)))
            if missing.isEmpty { return p }

            let live = Set(await session.allTasks.filter { $0.state == .running || $0.state == .suspended }.compactMap(\.taskDescription))
            for n in missing where !live.contains("\(name)|\(n)") {
                // It may have landed between the two looks.
                if load(draft, clip.id)?.etags["\(n)"] != nil { continue }
                let problem = lock.withLock { problems.removeValue(forKey: "\(name)|\(n)") }
                tries[n, default: 0] += problem == nil ? 0 : 1
                if let problem {
                    switch problem {
                    case .signedOut, .offline: throw problem
                    case .server(410, _): throw problem
                    case .server where tries[n]! >= 4: throw problem
                    default: try await Task.sleep(for: .seconds(tries[n]!))
                    }
                }
                let slice = files.slice(draft, clip.id, n)
                try cut(file, from: (n - 1) * p.part, count: p.size(n), to: slice)
                let t = session.uploadTask(with: api.partRequest(p, n), fromFile: slice)
                t.taskDescription = "\(name)|\(n)"
                t.resume()
            }
            try await Task.sleep(for: .milliseconds(300))
        }
    }

    private func cut(_ file: URL, from: Int, count: Int, to: URL) throws {
        let h = try FileHandle(forReadingFrom: file)
        defer { try? h.close() }
        try h.seek(toOffset: UInt64(from))
        guard let d = try h.read(upToCount: count), d.count == count else { throw APIError.server(0, "A file in this post is damaged. Remove it and add it again.") }
        try d.write(to: to, options: .atomic)
    }

    private func load(_ draft: String, _ clip: String) -> Progress? {
        lock.withLock { (try? Data(contentsOf: files.progress(draft, clip))).flatMap { try? JSONDecoder().decode(Progress.self, from: $0) } }
    }
    private func save(_ p: Progress, _ draft: String, _ clip: String) {
        lock.withLock { try? JSONEncoder().encode(p).write(to: files.progress(draft, clip), options: .atomic) }
    }

    // MARK: From the system. These also arrive when the app was closed and woken again.

    func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.withLock { replies[dataTask.taskIdentifier, default: Data()].append(data) }
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, didSendBodyData n: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        if let d = task.taskDescription { lock.withLock { moving[d] = totalBytesSent } }
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let d = task.taskDescription else { return }
        let bits = d.split(separator: "|").map(String.init)
        guard bits.count == 3, let n = Int(bits[2]) else { return }
        lock.withLock {
            let reply = replies.removeValue(forKey: task.taskIdentifier) ?? Data()
            let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
            moving[d] = nil
            try? FileManager.default.removeItem(at: files.slice(bits[0], bits[1], n))
            if let error {
                if (error as? URLError)?.code != .cancelled { problems[d] = API.problem(error) }
            } else if status == 200, let a = try? JSONDecoder().decode(Answer.self, from: reply) {
                let at = files.progress(bits[0], bits[1])
                if var p = (try? Data(contentsOf: at)).flatMap({ try? JSONDecoder().decode(Progress.self, from: $0) }) {
                    p.etags["\(n)"] = a.etag
                    try? JSONEncoder().encode(p).write(to: at, options: .atomic)
                }
            } else { problems[d] = API.problem(status, reply) }
        }
    }
}
