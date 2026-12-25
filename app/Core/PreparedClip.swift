import AVFoundation
import Foundation
import UniformTypeIdentifiers

/// A video or recording ready for the site: a format every browser plays, a sensible size, and no location or device details.
struct PreparedClip: Sendable {
    var type: Clip.Kind
    /// In a temporary folder. Whoever takes it moves it.
    var file: URL
    var w = 0
    var h = 0
    var seconds: Int
    var bytes: Int
    var poster: Prepared?

    struct Unreadable: LocalizedError { var errorDescription: String? { "That file couldn’t be prepared. If it’s long, keep the app open until it’s done." } }

    /// Just under what Mastodon takes (99 MB), then Bluesky (300 MB, 10 minutes).
    private static let goals: [(bytes: Int, seconds: Double)] = [(97_000_000, .infinity), (290_000_000, 600)]

    static func make(_ url: URL) async throws -> PreparedClip {
        let asset = AVURLAsset(url: url)
        do {
            if let v = try await asset.loadTracks(withMediaType: .video).first { return try await video(asset, v) }
            guard try await !asset.loadTracks(withMediaType: .audio).isEmpty else { throw Unreadable() }
            return try await audio(asset)
        } catch is CancellationError { throw CancellationError() } catch let e as Unreadable { throw e } catch {
            print("clip:", error)
            throw Unreadable()
        }
    }

    /// The app's own recordings are already in the right format.
    static func recording(_ url: URL) async throws -> PreparedClip {
        let seconds = try await AVURLAsset(url: url).load(.duration).seconds
        return PreparedClip(type: .audio, file: url, seconds: max(1, Int(seconds.rounded())), bytes: size(url))
    }

    private static func audio(_ asset: AVAsset) async throws -> PreparedClip {
        let out = try await export(asset, AVAssetExportPresetAppleM4A, .m4a)
        return try await recording(out)
    }

    private static func video(_ asset: AVAsset, _ track: AVAssetTrack) async throws -> PreparedClip {
        let length = try await asset.load(.duration)
        let (size, turn, formats, rate) = try await track.load(.naturalSize, .preferredTransform, .formatDescriptions, .estimatedDataRate)
        // Only picture and sound are carried over. iPhones also store tracks and notes about where a video was made.
        let plain = AVMutableComposition()
        let all = CMTimeRange(start: .zero, duration: length)
        guard let v = plain.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw Unreadable() }
        try v.insertTimeRange(all, of: track, at: .zero)
        v.preferredTransform = turn
        if let s = try await asset.loadTracks(withMediaType: .audio).first, let a = plain.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            try? a.insertTimeRange(all, of: s, at: .zero)
        }

        // A video that's already right is left alone, so it loses nothing.
        let ready = formats.first?.mediaSubType == .h264 && max(size.width, size.height) <= 1920 && rate <= 14_000_000
        let choices = (ready ? [AVAssetExportPresetPassthrough] : []) + [AVAssetExportPreset1920x1080, AVAssetExportPreset1280x720]
        for goal in goals where length.seconds <= goal.seconds {
            for preset in choices {
                let guess = preset == AVAssetExportPresetPassthrough ? Int(Double(rate) / 8 * length.seconds) : await estimate(plain, preset)
                guard guess <= goal.bytes else { continue }
                let out = try await export(plain, preset, .mp4)
                if Self.size(out) <= goal.bytes { return try await finish(out) }
                try? FileManager.default.removeItem(at: out)
            }
        }
        // Too long for either network. The site takes it, and they get a link.
        return try await finish(export(plain, AVAssetExportPreset1280x720, .mp4))
    }

    private static func finish(_ url: URL) async throws -> PreparedClip {
        let asset = AVURLAsset(url: url)
        guard let t = try await asset.loadTracks(withMediaType: .video).first else { throw Unreadable() }
        let (size, turn) = try await t.load(.naturalSize, .preferredTransform)
        let seconds = try await asset.load(.duration).seconds
        let box = CGRect(origin: .zero, size: size).applying(turn)
        let still = AVAssetImageGenerator(asset: asset)
        still.appliesPreferredTrackTransform = true
        // The first frame is often black or blurred.
        let frame = try await still.image(at: CMTime(seconds: min(1, seconds / 3), preferredTimescale: 600)).image
        return PreparedClip(type: .video, file: url, w: Int(abs(box.width).rounded()), h: Int(abs(box.height).rounded()), seconds: max(1, Int(seconds.rounded())), bytes: Self.size(url), poster: try Prepared.make(frame))
    }

    private static func estimate(_ asset: AVAsset, _ preset: String) async -> Int {
        guard let s = AVAssetExportSession(asset: asset, presetName: preset) else { return .max }
        s.outputFileType = .mp4
        let n: Int64 = await withCheckedContinuation { done in s.estimateOutputFileLength { n, _ in done.resume(returning: n) } }
        return Int(n) // Zero when it can't tell. The real size is checked after.
    }

    private static func export(_ asset: AVAsset, _ preset: String, _ type: AVFileType) async throws -> URL {
        guard let s = AVAssetExportSession(asset: asset, presetName: preset) else { throw Unreadable() }
        let to = temporary(type == .mp4 ? "mp4" : "m4a")
        s.shouldOptimizeForNetworkUse = true // Starts playing before it has all arrived.
        s.metadataItemFilter = .forSharing()
        do { try await s.export(to: to, as: type) } catch {
            try? FileManager.default.removeItem(at: to)
            throw error
        }
        return to
    }

    static func temporary(_ ext: String) -> URL { URL.temporaryDirectory.appending(path: UUID().uuidString + "." + ext) }
    static func size(_ u: URL) -> Int { (try? FileManager.default.attributesOfItem(atPath: u.path)[.size] as? Int) ?? 0 }

    /// Keeps a file that another app is only lending for a moment.
    static func keep(_ url: URL) throws -> URL {
        let to = temporary(url.pathExtension.isEmpty ? "mov" : url.pathExtension)
        try FileManager.default.copyItem(at: url, to: to)
        return to
    }
}

/// A photo, video or recording on its way into a post. Loads when asked.
struct PhotoSource: Sendable {
    enum Ready: Sendable { case photo(Prepared), clip(PreparedClip) }
    var prepare: @Sendable () async throws -> Ready

    static func file(_ url: URL) -> PhotoSource {
        PhotoSource {
            let open = url.startAccessingSecurityScopedResource()
            defer { if open { url.stopAccessingSecurityScopedResource() } }
            let type = UTType(filenameExtension: url.pathExtension)
            return type?.conforms(to: .audiovisualContent) == true ? .clip(try await PreparedClip.make(url)) : .photo(try Prepared.make(url))
        }
    }
    static func data(_ load: @escaping @Sendable () async throws -> Data?) -> PhotoSource {
        PhotoSource { guard let d = try await load() else { throw Prepared.Unreadable() }; return .photo(try Prepared.make(d)) }
    }
    /// A video or audio file that's ours to delete afterward.
    static func clip(_ load: @escaping @Sendable () async throws -> URL?) -> PhotoSource {
        PhotoSource {
            guard let u = try await load() else { throw PreparedClip.Unreadable() }
            defer { try? FileManager.default.removeItem(at: u) }
            return .clip(try await PreparedClip.make(u))
        }
    }
    static func recording(_ url: URL) -> PhotoSource { PhotoSource { .clip(try await PreparedClip.recording(url)) } }
}
