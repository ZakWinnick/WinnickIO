import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WinnickIO

/// A pretend winnick.io. It remembers what it's sent and can drop the line after saving.
final class FakeSite: URLProtocol {
    nonisolated(unsafe) static var posts: [String: [String: Any]] = [:]
    nonisolated(unsafe) static var uploads = 0
    nonisolated(unsafe) static var log: [String] = []
    nonisolated(unsafe) static var dropAfter: String?
    nonisolated(unsafe) static var parts: [Int: Int] = [:]
    nonisolated(unsafe) static var failPart: (n: Int, status: Int)?
    nonisolated(unsafe) static var partSize = 40_000
    static func reset() { posts = [:]; uploads = 0; log = []; dropAfter = nil; parts = [:]; failPart = nil; partSize = 40_000 }
    static var configuration: URLSessionConfiguration { let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [FakeSite.self]; return c }
    static var session: URLSession { URLSession(configuration: configuration) }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let path = request.url!.path, method = request.httpMethod!
        let key = "\(method) \(path)"
        Self.log.append(key)
        var body = Data()
        if let s = request.httpBodyStream { s.open(); var b = [UInt8](repeating: 0, count: 65536); while case let n = s.read(&b, maxLength: b.count), n > 0 { body.append(b, count: n) }; s.close() }
        var status = 200, out: Any = [:]
        if request.value(forHTTPHeaderField: "Authorization") != "Bearer wio_test" { status = 401; out = ["error": "no"] }
        else if path == "/api/media" { Self.uploads += 1; let n = "/uploads/2026/p\(Self.uploads)"; out = ["src": n + ".jpg", "small": n + "-s.jpg", "w": 4, "h": 3] }
        else if path == "/api/media/clips" { out = ["key": "2026/abcdefghijkl.\(((try! JSONSerialization.jsonObject(with: body)) as! [String: Any])["ext"]!)", "upload": "u\(Self.log.filter { $0 == key }.count)", "part": Self.partSize] }
        else if path == "/api/media/clips/part" {
            let n = Int(URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!.queryItems!.first { $0.name == "n" }!.value!)!
            if let f = Self.failPart, f.n == n { Self.failPart = nil; status = f.status; out = ["error": "no"] } else { Self.parts[n, default: 0] += 1; out = ["n": n, "etag": "e\(n)"] }
        }
        else if path == "/api/media/clips/finish" { let b = (try! JSONSerialization.jsonObject(with: body)) as! [String: Any]; let k = b["key"] as! String; out = ["type": k.hasSuffix("mp4") ? "video" : "audio", "src": "/uploads/\(k)", "bytes": (b["parts"] as! [Any]).count] }
        else if path == "/api/accounts" { out = ["bluesky": ["connected": true, "handle": "winnick.io"], "mastodon": ["connected": false]] }
        else if path == "/api/posts", method == "GET" { let want = request.url!.query!.contains("status=draft") ? "draft" : "published"; out = ["posts": Self.posts.values.filter { $0["status"] as? String == want }] }
        else {
            let input = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
            let id = method == "POST" ? input["id"] as! String : String(path.split(separator: "/").last!)
            if method == "PATCH", Self.posts[id] == nil { status = 404; out = ["error": "No such post."] }
            else {
                if method == "PATCH" || Self.posts[id] == nil {
                    var p = input
                    p["id"] = id; p["tags"] = []; p["crossposts"] = []; p["url"] = "https://winnick.io/x.html"
                    p["published_at"] = "2026-12-25T18:00:00.123Z"; p["updated_at"] = "2026-12-25T18:00:00.123Z"
                    Self.posts[id] = p
                }
                out = Self.posts[id]!
            }
        }
        if Self.dropAfter == key { Self.dropAfter = nil; client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost)); return }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: try! JSONSerialization.data(withJSONObject: out))
        client?.urlProtocolDidFinishLoading(self)
    }
}

func picture(_ w: Int, _ h: Int, orientation: Int = 1) -> Data {
    let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.displayP3)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    c.setFillColor(CGColor(red: 1, green: 0.3, blue: 0.1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h / 2))
    let d = NSMutableData(), out = CGImageDestinationCreateWithData(d, UTType.jpeg.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(out, c.makeImage()!, [kCGImagePropertyOrientation: orientation, kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 38.3, kCGImagePropertyGPSLatitudeRef: "N"]] as CFDictionary)
    CGImageDestinationFinalize(out)
    return d as Data
}

/// A real little movie with sound and a location in it, like a phone makes.
func movie(_ w: Int, _ h: Int, seconds: Double, turned: Bool = false, codec: AVVideoCodecType = .h264) async throws -> URL {
    let to = URL.temporaryDirectory.appending(path: UUID().uuidString + ".mov")
    let out = try AVAssetWriter(outputURL: to, fileType: .mov)
    let place = AVMutableMetadataItem()
    place.identifier = .quickTimeMetadataLocationISO6709; place.dataType = kCMMetadataBaseDataType_UTF8 as String; place.value = "+38.2975-122.2869/" as NSString
    out.metadata = [place]
    let v = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: codec, AVVideoWidthKey: w, AVVideoHeightKey: h])
    if turned { v.transform = CGAffineTransform(rotationAngle: .pi / 2) }
    let frames = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: v, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
    out.add(v)
    #expect(out.startWriting()); out.startSession(atSourceTime: .zero)
    for i in 0..<Int(seconds * 10) {
        while !v.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
        var b: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, frames.pixelBufferPool!, &b)
        CVPixelBufferLockBaseAddress(b!, [])
        let p = CVPixelBufferGetBaseAddress(b!)!.assumingMemoryBound(to: UInt8.self), count = CVPixelBufferGetDataSize(b!)
        for k in stride(from: 0, to: count, by: 97) { p[k] = UInt8((k / 97 + i * 13) % 255) }
        CVPixelBufferUnlockBaseAddress(b!, [])
        frames.append(b!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: 10))
    }
    v.markAsFinished()
    await out.finishWriting()
    #expect(out.status == .completed)
    return to
}
func tone(_ seconds: Double) throws -> URL {
    let to = URL.temporaryDirectory.appending(path: UUID().uuidString + ".wav")
    let f = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    let file = try AVAudioFile(forWriting: to, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16])
    let b = AVAudioPCMBuffer(pcmFormat: f, frameCapacity: AVAudioFrameCount(seconds * 44100))!
    b.frameLength = b.frameCapacity
    for i in 0..<Int(b.frameLength) { b.floatChannelData![0][i] = sinf(Float(i) * 0.05) * 0.4 }
    try file.write(from: b)
    return to
}

@Suite(.serialized) @MainActor struct SendingTests {
    let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
    func library() -> Library {
        let f = DraftFiles(root: root)
        let l = Library(files: f, token: "wio_test", uploads: Uploads(files: f, configuration: FakeSite.configuration))
        l.session = FakeSite.session
        return l
    }
    init() { FakeSite.reset() }

    @Test func publishesWithPhotosAndCleansUp() async throws {
        let l = library(), id = l.newDraft(body: "Hello").id
        await l.add([.data { picture(3000, 2000) }], to: id)
        l.change(id) { $0.photos[0].alt = "A test"; $0.services = [.bluesky] }
        l.publish(id)
        await settle(l, id)
        #expect(l.draft(id) == nil && l.posts.map(\.id) == [id] && FakeSite.uploads == 1)
        let p = try #require(FakeSite.posts[id])
        #expect(p["status"] as? String == "published" && p["crosspost"] as? [String] == ["bluesky"])
        #expect((p["photos"] as? [[String: Any]])?.first?["alt"] as? String == "A test")
        #expect(DraftFiles(root: root).all().isEmpty)
    }

    @Test func aDroppedLineNeverPostsTwice() async throws {
        let l = library(), id = l.newDraft(body: "Once").id
        await l.add([.data { picture(40, 30) }], to: id)
        FakeSite.dropAfter = "POST /api/posts"
        l.publish(id)
        await settle(l, id)
        #expect(l.draft(id)?.goal == .publish && l.draft(id)?.problem == nil)
        // Even after the app is closed and opened again.
        let again = library()
        #expect(again.draft(id)?.photos.first?.remote != nil)
        await again.sendWaiting()
        #expect(again.draft(id) == nil && FakeSite.posts.count == 1 && FakeSite.uploads == 1)
    }

    @Test func leavingSavesADraftThenPublishUpdatesIt() async throws {
        let l = library(), id = l.newDraft(body: "Later").id
        l.close(id)
        await settle(l, id)
        #expect(FakeSite.posts[id]?["status"] as? String == "draft" && l.draft(id) == nil && l.siteDrafts.count == 1)
        l.edit(l.siteDrafts[0])
        l.change(id) { $0.body = "Now" }
        l.publish(id)
        await settle(l, id)
        #expect(FakeSite.posts[id]?["body"] as? String == "Now" && l.posts.count == 1 && l.siteDrafts.isEmpty)
    }

    @Test func emptyAndUnchangedDraftsDisappear() async throws {
        let l = library()
        let a = l.newDraft().id
        l.close(a)
        #expect(l.drafts.isEmpty && FakeSite.log.isEmpty)
        let b = l.newDraft(body: "Live").id
        l.publish(b); await settle(l, b)
        l.edit(l.posts[0]); l.close(b)
        #expect(l.drafts.isEmpty)
        // A changed live post keeps its edit here until Update.
        l.edit(l.posts[0]); l.change(b) { $0.body = "Changed" }; l.close(b)
        #expect(l.draft(b)?.live == true && FakeSite.posts[b]?["body"] as? String == "Live")
    }

    @Test func aBadTokenDisconnectsButKeepsTheWords() async throws {
        let l = Library(files: DraftFiles(root: root), token: "wio_old")
        l.session = FakeSite.session
        let id = l.newDraft(body: "Keep me").id
        l.publish(id); await settle(l, id)
        #expect(l.token == nil && DraftFiles(root: root).load(id)?.body == "Keep me")
    }

    @Test func refreshReadsEverything() async throws {
        let l = library(), id = l.newDraft(body: "Hi").id
        l.publish(id); await settle(l, id)
        let fresh = library()
        await fresh.refresh()
        #expect(fresh.posts.first?.body == "Hi" && fresh.accounts?[.bluesky].handle == "winnick.io" && fresh.accounts?[.mastodon].connected == false && fresh.accounts?[.x].connected == false && fresh.problem == nil)
    }

    @Test func aNewNetworkStartsOnAndStaysOff() {
        #expect(Library.usual(kept: nil, known: nil) == Set(Service.allCases))
        #expect(Library.usual(kept: ["bluesky"], known: nil) == [.bluesky, .x])
        #expect(Library.usual(kept: ["bluesky"], known: ["bluesky", "mastodon", "x"]) == [.bluesky])
    }

    @Test func videoGoesUpInPartsThenPublishes() async throws {
        let l = library(), id = l.newDraft(body: "Watch").id, source = try await movie(640, 360, seconds: 2)
        await l.add([.file(source)], to: id)
        let c = try #require(l.draft(id)?.clips.first)
        #expect(c.type == .video && c.w == 640 && c.h == 360 && c.seconds == 2 && c.bytes > 0 && l.problem == nil)
        l.change(id) { $0.clips[0].alt = "Noise" }
        FakeSite.partSize = c.bytes / 3
        FakeSite.failPart = (2, 500) // One part fails once and is sent again.
        l.publish(id)
        await settle(l, id)
        let p = try #require(FakeSite.posts[id]), clip = try #require((p["clips"] as? [[String: Any]])?.first)
        #expect(clip["src"] as? String == "/uploads/2026/abcdefghijkl.mp4" && clip["alt"] as? String == "Noise" && clip["w"] as? Int == 640 && clip["poster"] as? String == "/uploads/2026/p1.jpg")
        #expect(FakeSite.parts.count >= 3 && FakeSite.parts.values.allSatisfy { $0 == 1 } && l.draft(id) == nil && l.posts.first?.clips.count == 1)
        #expect((try? FileManager.default.contentsOfDirectory(atPath: root.appending(path: "Drafts").path))?.isEmpty == true)
    }

    @Test func anInterruptedUploadPicksUpWhereItStopped() async throws {
        let l = library(), id = l.newDraft(body: "Listen").id
        await l.add([.file(try tone(8))], to: id)
        let c = try #require(l.draft(id)?.clips.first)
        #expect(c.type == .audio && c.seconds == 8 && c.poster == nil)
        FakeSite.partSize = c.bytes / 4
        FakeSite.dropAfter = "POST /api/media/clips/finish"
        l.publish(id)
        await settle(l, id)
        #expect(l.draft(id)?.goal == .publish && l.draft(id)?.problem == nil && FakeSite.posts.isEmpty)
        let sent = FakeSite.parts
        let again = library()
        await again.sendWaiting()
        #expect(FakeSite.parts == sent && FakeSite.posts.count == 1 && again.draft(id) == nil)
        #expect(FakeSite.log.filter { $0 == "POST /api/media/clips" }.count == 1)
    }

    @Test func aForgottenUploadStartsOver() async throws {
        let l = library(), id = l.newDraft(body: "Again").id
        await l.add([.file(try tone(3))], to: id)
        FakeSite.failPart = (1, 410)
        l.publish(id)
        await settle(l, id)
        #expect(FakeSite.posts.count == 1 && FakeSite.log.filter { $0 == "POST /api/media/clips" }.count == 2)
    }

    @Test func draftsAndPostsFromTheFirstVersionStillOpen() async throws {
        let folder = root.appending(path: "Drafts/old-draft-1")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(#"{"id":"old-draft-1","title":"","body":"Kept","label":"","photos":[],"services":["bluesky"],"edited":"2026-12-25T18:00:00.000Z","onSite":false,"live":false}"#.utf8).write(to: folder.appending(path: "draft.json"))
        #expect(library().draft("old-draft-1")?.body == "Kept" && library().draft("old-draft-1")?.clips.isEmpty == true)
    }

    private func settle(_ l: Library, _ id: String) async {
        try? await Task.sleep(for: .milliseconds(80))
        for _ in 0..<1500 where l.sending.contains(id) { try? await Task.sleep(for: .milliseconds(20)) }
    }
}

struct PhotoTests {
    private func info(_ d: Data) -> [CFString: Any] { CGImageSourceCopyPropertiesAtIndex(CGImageSourceCreateWithData(d as CFData, nil)!, 0, nil) as! [CFString: Any] }

    @Test func resizesTurnsUprightAndDropsLocation() throws {
        let p = try Prepared.make(picture(4000, 3000, orientation: 6))
        #expect(p.w == 1500 && p.h == 2000)
        let a = info(p.full), b = info(p.small)
        #expect(a[kCGImagePropertyGPSDictionary] == nil && b[kCGImagePropertyGPSDictionary] == nil)
        #expect((a[kCGImagePropertyOrientation] as? Int ?? 1) == 1)
        let w = b[kCGImagePropertyPixelWidth] as! Int, h = b[kCGImagePropertyPixelHeight] as! Int
        #expect(w <= 1000 && h <= 1400 && p.small.count < 900_000)
    }
    @Test func smallPhotosStaySmall() throws { let p = try Prepared.make(picture(300, 200)); #expect(p.w == 300 && p.h == 200) }
    @Test func rejectsOtherFiles() { #expect(throws: Prepared.Unreadable.self) { try Prepared.make(Data("nope".utf8)) } }
}

struct ClipTests {
    private func places(_ u: URL) async throws -> Int {
        let a = AVURLAsset(url: u)
        var n = 0
        for f in try await a.load(.availableMetadataFormats) { n += try await a.loadMetadata(for: f).filter { $0.identifier?.rawValue.lowercased().contains("location") == true || $0.identifier?.rawValue.contains("xyz") == true }.count }
        return n
    }
    @Test func aBigTurnedVideoIsShrunkUprightAndForgetsWhereItWas() async throws {
        let source = try await movie(2560, 1440, seconds: 1, turned: true)
        #expect(try await places(source) > 0)
        let c = try await PreparedClip.make(source)
        #expect(c.type == .video && c.w < c.h && max(c.w, c.h) <= 1920 && c.bytes > 0, "\(c.w) x \(c.h)")
        #expect(try await places(c.file) == 0)
        let t = try #require(try await AVURLAsset(url: c.file).loadTracks(withMediaType: .video).first)
        #expect(try await t.load(.formatDescriptions).first?.mediaSubType == .h264)
        let still = try #require(c.poster)
        #expect(still.w < still.h && c.file.pathExtension == "mp4")
        // Browsers start playing before it has all arrived only if the index comes first.
        let d = try Data(contentsOf: c.file)
        let moov = try #require(d.range(of: Data("moov".utf8))), mdat = try #require(d.range(of: Data("mdat".utf8)))
        #expect(moov.lowerBound < mdat.lowerBound)
    }
    @Test func aVideoThatIsReadyKeepsItsQuality() async throws {
        let source = try await movie(1280, 720, seconds: 1)
        let c = try await PreparedClip.make(source)
        #expect(c.w == 1280 && c.h == 720 && c.file.pathExtension == "mp4")
        #expect(try await places(c.file) == 0)
    }
    @Test func recordingsBecomeM4A() async throws {
        let c = try await PreparedClip.make(try tone(3))
        #expect(c.type == .audio && c.seconds == 3 && c.file.pathExtension == "m4a" && c.poster == nil)
    }
    @Test func otherFilesAreTurnedAway() async throws {
        let u = URL.temporaryDirectory.appending(path: "nope.mp4")
        try Data("nope".utf8).write(to: u)
        await #expect(throws: PreparedClip.Unreadable.self) { try await PreparedClip.make(u) }
    }
    /// The rule that decides when winnick.io shows up in the share sheet.
    @Test func theShareSheetOffersUsForTheRightThings() throws {
        let plug = try #require(Bundle.main.builtInPlugInsURL).appending(path: "Share.appex/Info.plist")
        let info = try #require(NSDictionary(contentsOf: plug)), ext = info["NSExtension"] as? [String: Any], at = ext?["NSExtensionAttributes"] as? [String: Any]
        let rule = NSPredicate(format: try #require(at?["NSExtensionActivationRule"] as? String))
        func shows(_ types: String...) -> Bool { rule.evaluate(with: ["extensionItems": [["attachments": types.map { ["registeredTypeIdentifiers": [$0]] }]]]) }
        #expect(shows("public.jpeg") && shows("public.heic", "public.heic") && shows("com.apple.quicktime-movie") && shows("public.mpeg-4") && shows("com.apple.m4a-audio") && shows("public.mp3") && shows("public.url") && shows("public.plain-text"))
        #expect(!shows("com.adobe.pdf") && !shows("public.file-url") && !shows("com.apple.mapkit.map-item"))
    }
    @Test func timesReadRight() { #expect(42.clock == "0:42" && 185.clock == "3:05" && 3729.clock == "1:02:09") }
}

struct TextTests {
    @Test func oldHTMLReadsAsMarkdown() {
        #expect(Markup.markdown("<p>Out with the <a href=\"https://a.example\">Club</a> &amp; friends.</p> <p>Fun!</p>") == "Out with the [Club](https://a.example) & friends.\n\nFun!")
        #expect(Markup.plain("Hi [there](https://a.example) **you**") == "Hi there you")
        #expect(Markup.markdown("1 < 2 and a > b") == "1 < 2 and a > b")
    }
    private func found(_ t: String, _ s: Highlight.Style) -> [String] { Highlight.spans(t).filter { $0.style == s }.map { (t as NSString).substring(with: $0.range) } }

    @Test func markdownIsStyledAsItIsTyped() {
        let t = "# Big 🎉\nOut with the [Bay_Area_Club](https://a.example/x_y_z) **today** and *so* much _fun_.\n> Quoted\nSee https://b.example/one_two_three."
        #expect(found(t, .heading) == ["Big 🎉"] && found(t, .quote) == ["> Quoted"])
        #expect(found(t, .link) == ["Bay_Area_Club", "https://b.example/one_two_three"])
        #expect(found(t, .bold) == ["today"] && found(t, .italic) == ["so", "fun"])
        #expect(found("2 * 3 * 4, snake_case_name, **open", .bold).isEmpty && found("2 * 3 * 4, snake_case_name", .italic).isEmpty)
    }
    @Test func addressesAreRecognized() {
        #expect(Highlight.address(" https://a.example/b?c=1 ") == "https://a.example/b?c=1")
        #expect(Highlight.address("see https://a.example") == nil && Highlight.address("words") == nil && Highlight.address(nil) == nil)
    }
    @Test func deliveryReadsPlainly() throws {
        let json = #"{"id":"a","path":"/x","title":"","label":null,"body":"x","photos":[],"tags":[],"status":"published","crosspost":["bluesky","mastodon"],"published_at":"2026-12-25T18:00:00.000Z","updated_at":"2026-12-25T18:00:00Z","url":"https://winnick.io/x","crossposts":[{"service":"mastodon","status":"failed","url":null,"error":"Down","attempts":1},{"service":"instagram","status":"sent","url":"https://i.g","error":null,"attempts":0}]}"#
        let p = try API.decoder.decode(Post.self, from: Data(json.utf8))
        #expect(p.delivery(to: .bluesky) == .sending && p.delivery(to: .mastodon) == .failed("Down") && p.isSending)
    }
}
