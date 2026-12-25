import SwiftUI

@main struct WinnickApp: App {
    @State private var library: Library
    @State private var nav = Navigator.shared
    @Environment(\.scenePhase) private var phase

    init() {
        #if DEBUG
        if let screen = Demo.screen { _library = State(initialValue: Demo.library(screen)); return }
        #endif
        let files = DraftFiles()
        let l = Library(files: files, uploads: .background(files))
        l.watchConnection()
        _library = State(initialValue: l)
    }

    var body: some Scene {
        #if os(macOS)
        Window("winnick.io", id: "main") { root.frame(minWidth: 760, minHeight: 520) }
            .defaultSize(width: 1240, height: 780)
            .windowToolbarStyle(.unified)
            .commands { commands }
        Settings { SettingsView().environment(library).environment(nav).frame(width: 460, height: 420).preferredColorScheme(.dark) }
        #else
        WindowGroup { root }.commands { commands }
            .backgroundTask(.urlSession(Uploads.id)) { await library.finishInBackground() }
        #endif
    }

    private var root: some View {
        RootView()
            .environment(library).environment(nav)
            .preferredColorScheme(.dark).tint(Theme.link)
            #if DEBUG
            .task { if Demo.screen == "tour" { await Demo.tour(library) } }
            #endif
            #if os(macOS) && DEBUG
            .onAppear { if Demo.isOn { NSApp.activate(ignoringOtherApps: true) } }
            #endif
            .onChange(of: phase) { _, now in
                guard !Demo.isOn else { return }
                if now == .active { Task { await library.refresh() } }
            }
    }

    @CommandsBuilder private var commands: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Post") { nav.wantsNewPost = true }.keyboardShortcut("n")
        }
        CommandGroup(after: .toolbar) {
            Button("Refresh") { Task { await library.refresh() } }.keyboardShortcut("r")
        }
    }
}

/// What's open. Shared so Siri, the Action button and the menu bar can start a post.
@MainActor @Observable final class Navigator {
    static let shared = Navigator()
    enum Item: Hashable { case draft(String), post(String) }
    var open: Item?
    var wantsNewPost = false
}

struct RootView: View {
    @Environment(Library.self) private var library
    @Environment(Navigator.self) private var nav
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var width
    private var wide: Bool { width == .regular }
    #else
    private let wide = true
    #endif

    var body: some View {
        Group {
            if library.token == nil { ConnectView() } else {
                NavigationSplitView {
                    PostList(wide: wide).navigationSplitViewColumnWidth(min: 280, ideal: 330, max: 420)
                } detail: {
                    Detail().frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.bg)
                        #if os(macOS)
                        .toolbar(removing: .title)
                        #endif
                }
                .navigationSplitViewStyle(.balanced)
            }
        }
        .background(Theme.bg)
        .onChange(of: nav.wantsNewPost, initial: true) { _, wants in
            guard wants, library.token != nil else { return }
            nav.wantsNewPost = false
            nav.open = .draft(library.newDraft().id)
        }
        .onChange(of: nav.open) { old, new in
            // Leaving a draft saves it, however it was left.
            if case .draft(let id) = old, old != new { library.close(id) }
            // A draft kept on the site opens ready to write.
            if case .post(let id) = new, let p = library.post(id), p.isDraft { nav.open = .draft(library.edit(p).id) }
        }
        .alert("Something Went Wrong", isPresented: .init(get: { library.problem != nil }, set: { if !$0 { library.problem = nil } })) {
            Button("OK") {}
        } message: { Text(library.problem ?? "") }
    }
}

private struct Detail: View {
    @Environment(Library.self) private var library
    @Environment(Navigator.self) private var nav
    var body: some View {
        switch nav.open {
        case .draft(let id):
            if let d = library.draft(id) {
                if d.goal == .publish { SendingView(id: id) } else { Composer(id: id, starting: d.isEmpty).id(id) }
            } else if library.post(id) != nil {
                PostView(id: id).id(id) // It just went out.
            } else { nothing }
        case .post(let id):
            if library.post(id) != nil { PostView(id: id).id(id) } else { nothing }
        case nil: nothing
        }
    }
    private var nothing: some View {
        VStack(spacing: 18) {
            Text("Nothing Open").font(.head(24)).foregroundStyle(Theme.ink)
            Button("New Post") { nav.wantsNewPost = true }.buttonStyle(MainButton())
        }
    }
}

/// The icons in the writing toolbar. With Button Shapes on, the system pads its own buttons so much that a row of them
/// runs off the screen, so these draw a shape that fits inside the space they already have.
struct BarButton: ButtonStyle {
    @Environment(\.accessibilityShowButtonShapes) private var shapes
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background { if shapes { Capsule().fill(Theme.ink.opacity(0.16)).padding(.horizontal, 2).padding(.vertical, 3) } }
            .opacity(enabled ? (configuration.isPressed ? 0.5 : 1) : 0.4).contentShape(.rect)
    }
}

/// The orange button.
struct MainButton: ButtonStyle {
    var compact = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.text(compact ? 15 : 16, .bold)).foregroundStyle(Theme.bg)
            .padding(.horizontal, compact ? 16 : 22).frame(minHeight: compact ? 34 : 50)
            .background(Theme.accent.opacity(configuration.isPressed ? 0.8 : 1), in: .capsule)
            .opacity(enabled ? 1 : 0.4).contentShape(.capsule)
    }
}
