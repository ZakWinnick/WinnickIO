import AppIntents

/// For the Action button, Siri, Shortcuts and Spotlight.
struct NewPostIntent: AppIntent {
    static let title: LocalizedStringResource = "New Post"
    static let description = IntentDescription("Opens winnick.io ready to write.")
    static let openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        Navigator.shared.wantsNewPost = true
        return .result()
    }
}

struct WinnickShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: NewPostIntent(), phrases: ["New post in \(.applicationName)", "Write in \(.applicationName)"], shortTitle: "New Post", systemImageName: "square.and.pencil")
    }
}
