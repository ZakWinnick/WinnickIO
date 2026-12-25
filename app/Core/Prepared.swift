import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A photo ready for the site: turned upright, resized, and with no location or camera details.
struct Prepared: Sendable {
    var full: Data
    var small: Data
    var w: Int
    var h: Int

    struct Unreadable: LocalizedError { var errorDescription: String? { "That photo couldn’t be opened." } }

    static func make(_ url: URL) throws -> Prepared {
        guard let s = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else { throw Unreadable() }
        return try make(s)
    }
    static func make(_ data: Data) throws -> Prepared {
        guard let s = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { throw Unreadable() }
        return try make(s)
    }

    /// A still from a video.
    static func make(_ image: CGImage) throws -> Prepared {
        guard let d = jpeg(image, 0.95) else { throw Unreadable() }
        return try make(d)
    }

    private static func make(_ source: CGImageSource) throws -> Prepared {
        // Up to 2000 px on the long side. The small copy fits 1000 × 1400 and stays under Bluesky's limit.
        guard let full = thumbnail(source, 2000).flatMap(flat) else { throw Unreadable() }
        let scale = min(1, 1000 / CGFloat(full.width), 1400 / CGFloat(full.height))
        let long = max(1, Int((CGFloat(max(full.width, full.height)) * scale).rounded(.down)))
        guard let small = thumbnail(source, long).flatMap(flat), let a = jpeg(full, 0.86) else { throw Unreadable() }
        var quality = 0.82
        var b = jpeg(small, quality)
        while let c = b, c.count > 900_000, quality > 0.4 { quality -= 0.1; b = jpeg(small, quality) }
        guard let b else { throw Unreadable() }
        return Prepared(full: a, small: b, w: full.width, h: full.height)
    }

    private static func thumbnail(_ s: CGImageSource, _ max: Int) -> CGImage? {
        CGImageSourceCreateThumbnailAtIndex(s, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: max,
        ] as CFDictionary)
    }

    /// Redrawn in sRGB on white, so colors match everywhere and see-through areas don't turn black.
    private static func flat(_ i: CGImage) -> CGImage? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let c = CGContext(data: nil, width: i.width, height: i.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        let r = CGRect(x: 0, y: 0, width: i.width, height: i.height)
        c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        c.fill(r)
        c.draw(i, in: r)
        return c.makeImage()
    }

    private static func jpeg(_ i: CGImage, _ quality: Double) -> Data? {
        let d = NSMutableData()
        guard let out = CGImageDestinationCreateWithData(d, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(out, i, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(out) ? d as Data : nil
    }
}
