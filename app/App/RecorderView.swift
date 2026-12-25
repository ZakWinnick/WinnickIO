import AVFoundation
import SwiftUI

/// Records a voice note.
@MainActor @Observable final class Recorder: NSObject, AVAudioRecorderDelegate {
    enum Stage: Equatable { case ready, recording, done(URL, Int), blocked }
    private(set) var stage = Stage.ready
    private(set) var seconds = 0.0
    private(set) var levels: [CGFloat] = []
    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var ticker: Task<Void, Never>?

    func start() async {
        guard await AVAudioApplication.requestRecordPermission() else { stage = .blocked; return }
        drop()
        do {
            #if os(iOS)
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
            try s.setActive(true)
            #endif
            let r = try AVAudioRecorder(url: PreparedClip.temporary("m4a"), settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 96000])
            r.delegate = self
            r.isMeteringEnabled = true
            guard r.record() else { throw PreparedClip.Unreadable() }
            recorder = r
            levels = []; seconds = 0
            stage = .recording
            ticker = Task { [weak self] in
                while !Task.isCancelled, let self, let r = self.recorder, self.stage == .recording {
                    r.updateMeters()
                    self.seconds = r.currentTime
                    // From quiet (-50 dB) to loud (0 dB).
                    let loud = (Double(r.averagePower(forChannel: 0)) + 50) / 50
                    self.levels.append(CGFloat(max(0.04, min(1, loud))))
                    if self.levels.count > 60 { self.levels.removeFirst() }
                    try? await Task.sleep(for: .milliseconds(60))
                }
            }
        } catch { stage = .blocked }
    }

    func stop() {
        guard stage == .recording, let r = recorder else { return }
        seconds = r.currentTime
        ticker?.cancel()
        stage = .done(r.url, max(1, Int(seconds.rounded())))
        r.stop()
        recorder = nil
        Self.quiet()
    }
    /// Deletes what was recorded, unless a post has it.
    func drop() {
        ticker?.cancel()
        if let r = recorder { r.stop(); r.deleteRecording(); recorder = nil; Self.quiet() }
        if case .done(let u, _) = stage { try? FileManager.default.removeItem(at: u) }
        stage = .ready
    }
    private static func quiet() {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }
    // A phone call or another app can end it. What was recorded is kept.
    nonisolated func audioRecorderDidFinishRecording(_ r: AVAudioRecorder, successfully ok: Bool) { Task { @MainActor in self.stop() } }

    #if DEBUG
    func pretend() { stage = .recording; seconds = 42; levels = (0..<60).map(Self.wobble) }
    private static func wobble(_ i: Int) -> CGFloat {
        let x = Double(i)
        let fast = sin(x * 0.55), slow = cos(x * 0.17)
        return CGFloat(0.12 + 0.8 * abs(fast * slow))
    }
    #endif
}

struct RecorderView: View {
    var use: (PhotoSource) -> Void
    @State private var recorder = Recorder()
    @State private var taken = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            VStack(spacing: 26) {
                Spacer(minLength: 0)
                stage
                Spacer(minLength: 0)
            }
            .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.bg)
            .navigationTitle("Voice Note")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        #if os(macOS)
        .frame(width: 440, height: 380)
        #else
        .presentationDetents([.medium])
        #endif
        .interactiveDismissDisabled(recorder.stage != .ready && recorder.stage != .blocked)
        .preferredColorScheme(.dark)
        .onDisappear { if !taken { recorder.drop() } }
        #if DEBUG
        .onAppear { if Demo.screen == "record" { recorder.pretend() } }
        #endif
    }

    @ViewBuilder private var stage: some View {
        switch recorder.stage {
        case .blocked: blocked
        case .done(let url, let s): review(url, s)
        case .ready: controls(false)
        case .recording: controls(true)
        }
    }
    private var blocked: some View {
        VStack(spacing: 20) {
            Text("The Microphone Is Off").font(.head(24)).foregroundStyle(Theme.ink)
            Text("Allow winnick.io to use it in Settings, then try again.").font(.text(16)).foregroundStyle(Theme.dim).multilineTextAlignment(.center)
            Button("Open Settings") { settings() }.buttonStyle(MainButton())
        }
    }
    private func review(_ url: URL, _ s: Int) -> some View {
        VStack(spacing: 26) {
            SoundBar(url: url, seconds: s, alt: "").id(url)
            HStack(spacing: 12) {
                Button("Record Again") { Task { await recorder.start() } }.font(.text(16, .semibold)).foregroundStyle(Theme.link).buttonStyle(.plain).padding(12)
                Button("Add to Post") { taken = true; use(.recording(url)); dismiss() }.buttonStyle(MainButton())
            }
        }
    }
    private func controls(_ on: Bool) -> some View {
        VStack(spacing: 26) {
            Text(Int(recorder.seconds).clock).font(.head(56, .largeTitle)).monospacedDigit().foregroundStyle(on ? Theme.ink : Theme.faint)
            wave.frame(height: 64)
            Button { if on { recorder.stop() } else { Task { await recorder.start() } } } label: { RecordMark(on: on) }
                .buttonStyle(.plain).keyboardShortcut(.space, modifiers: []).accessibilityLabel(on ? "Stop" : "Record")
        }
    }

    private var wave: some View {
        HStack(spacing: 3) {
            ForEach(0..<60, id: \.self) { i in bar(i) }
        }
        .accessibilityHidden(true)
    }
    private func bar(_ i: Int) -> some View {
        let n = i - (60 - recorder.levels.count)
        let tall: CGFloat = n >= 0 ? 4 + 60 * recorder.levels[n] : 4
        return Capsule().fill(n >= 0 ? Theme.accent : Theme.line).frame(width: 2.5, height: tall)
    }
    private func settings() {
        #if os(iOS)
        if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) }
        #else
        if let u = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") { openURL(u) }
        #endif
    }
}

private struct RecordMark: View {
    var on: Bool
    var body: some View {
        let side: CGFloat = on ? 32 : 66
        ZStack {
            Circle().strokeBorder(Theme.line, lineWidth: 4)
            RoundedRectangle(cornerRadius: on ? 8 : 33).fill(Theme.accent).frame(width: side, height: side)
        }
        .frame(width: 84, height: 84).contentShape(.circle).animation(.snappy(duration: 0.2), value: on)
    }
}
