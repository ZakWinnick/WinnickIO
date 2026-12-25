import AVKit
import SwiftUI

/// Plays one recording. Starting another one stops it.
@MainActor @Observable final class Sound {
    private(set) var playing = false
    var at = 0.0
    private(set) var length: Double
    @ObservationIgnored var dragging = false
    @ObservationIgnored private let url: URL
    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var watch: Any?
    @ObservationIgnored private var end: NSObjectProtocol?
    private static weak var current: Sound?

    init(_ url: URL, seconds: Int) { self.url = url; length = Double(max(1, seconds)) }

    func toggle() { playing ? pause() : play() }
    func play() {
        if let c = Self.current, c !== self { c.pause() }
        Self.current = self
        Self.outLoud()
        if player == nil {
            let p = AVPlayer(url: url)
            watch = p.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 10), queue: .main) { [weak self] t in
                MainActor.assumeIsolated {
                    guard let self, !self.dragging else { return }
                    self.at = t.seconds
                    if let d = self.player?.currentItem?.duration.seconds, d.isFinite, d > 0 { self.length = d }
                }
            }
            end = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: p.currentItem, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.playing = false; self?.at = 0; self?.player?.seek(to: .zero) }
            }
            player = p
        }
        player?.play()
        playing = true
    }
    func pause() { player?.pause(); playing = false }
    func seek() { player?.seek(to: CMTime(seconds: at, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero); dragging = false }
    func stop() {
        pause()
        if let watch { player?.removeTimeObserver(watch) }
        if let end { NotificationCenter.default.removeObserver(end) }
        watch = nil; end = nil; player = nil
    }

    /// Heard even when the iPhone is set to silent, like any video app.
    static func outLoud() {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
    }
}

struct SoundBar: View {
    var alt: String
    @State private var sound: Sound
    init(url: URL, seconds: Int, alt: String) { self.alt = alt; _sound = State(initialValue: Sound(url, seconds: seconds)) }

    var body: some View {
        HStack(spacing: 14) {
            Button { sound.toggle() } label: {
                Image(systemName: sound.playing ? "pause.fill" : "play.fill").font(.system(size: 18, weight: .bold)).foregroundStyle(Theme.bg)
                    .frame(width: 46, height: 46).background(Theme.accent, in: .circle).contentShape(.circle)
            }
            .buttonStyle(.plain).accessibilityLabel(sound.playing ? "Pause" : "Play")
            VStack(alignment: .leading, spacing: 2) {
                if !alt.isEmpty { Text(alt).font(.text(15, .regular, .subheadline)).foregroundStyle(Theme.ink).lineLimit(2) }
                Slider(value: $sound.at, in: 0...max(sound.length, sound.at)) { if $0 { sound.dragging = true } else { sound.seek() } }
                    .tint(Theme.accent).controlSize(.small).accessibilityLabel("Position").accessibilityValue(Int(sound.at).clock)
            }
            Text(Int(sound.at > 0 ? sound.at : sound.length).clock).font(.text(14, .medium, .footnote)).monospacedDigit().foregroundStyle(Theme.dim).frame(minWidth: 40, alignment: .trailing)
        }
        .padding(12).background(Theme.card, in: .rect(cornerRadius: 16))
        .onDisappear { sound.stop() }
    }
}

/// A still with a play button. The player loads when it's wanted.
struct Film: View {
    var url: URL
    var still: URL?
    var w: Int
    var h: Int
    var alt: String
    @State private var player: AVPlayer?

    var body: some View {
        ZStack {
            Color.black
            if let player { VideoPlayer(player: player) } else {
                Button { start() } label: {
                    ZStack {
                        if let still { Picture(url: still, alt: "") }
                        PlayMark(size: 64)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityLabel(alt.isEmpty ? "Play Video" : "Play Video, \(alt)").accessibilityAddTraits(.isButton)
            }
        }
        .aspectRatio(max(0.56, min(2.4, CGFloat(max(w, 1)) / CGFloat(max(h, 1)))), contentMode: .fit)
        .onDisappear { player?.pause(); player = nil }
    }
    private func start() {
        Sound.outLoud()
        let p = AVPlayer(url: url)
        player = p
        p.play()
    }
}

struct PlayMark: View {
    var size: CGFloat
    var body: some View {
        Image(systemName: "play.fill").font(.system(size: size * 0.38, weight: .bold)).foregroundStyle(Theme.bg).offset(x: size * 0.03)
            .frame(width: size, height: size).background(Theme.accent, in: .circle)
    }
}

/// A small square for a video or recording, in lists and while writing.
struct ClipThumb: View {
    var type: Clip.Kind
    var still: URL?
    var alt: String
    var seconds: Int
    var size: CGFloat
    var body: some View {
        ZStack {
            Theme.card
            if let still { Picture(url: still, alt: "") } else {
                Image(systemName: "waveform").font(.system(size: size * 0.3, weight: .medium)).foregroundStyle(Theme.accent)
            }
            if type == .video { Image(systemName: "play.fill").font(.system(size: size * 0.2)).foregroundStyle(.white).shadow(color: .black.opacity(0.5), radius: 6) }
        }
        .frame(width: size, height: size)
        .overlay(alignment: .topLeading) {
            if size > 80 { Text(seconds.clock).font(.text(12, .bold, .caption)).monospacedDigit().foregroundStyle(Theme.ink).padding(.horizontal, 7).padding(.vertical, 2).background(Theme.bg.opacity(0.84), in: .rect(cornerRadius: 6)).padding(6) }
        }
        .clipShape(.rect(cornerRadius: size > 80 ? 12 : 10))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(type == .video ? "Video" : "Recording"), \(Duration.seconds(seconds).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .wide)))\(alt.isEmpty ? "" : ", " + alt)")
    }
}
