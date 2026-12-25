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
    static func reset() { posts = [:]; uploads = 0; log = []; dropAfter = nil }
    static var session: URLSession { let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [FakeSite.self]; return URLSession(configuration: c) }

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

@Suite(.serialized) @MainActor struct SendingTests {
    let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
    func library() -> Library {
        let l = Library(files: DraftFiles(root: root), token: "wio_test")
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
        #expect(fresh.posts.first?.body == "Hi" && fresh.accounts?[.bluesky].handle == "winnick.io" && fresh.accounts?[.mastodon].connected == false && fresh.problem == nil)
    }

    private func settle(_ l: Library, _ id: String) async {
        try? await Task.sleep(for: .milliseconds(80))
        for _ in 0..<200 where l.sending.contains(id) { try? await Task.sleep(for: .milliseconds(20)) }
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
