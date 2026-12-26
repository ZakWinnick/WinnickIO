import AuthenticationServices
import SwiftUI

struct ConnectView: View {
    @Environment(Library.self) private var library
    @Environment(\.webAuthenticationSession) private var web
    @State private var problem: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Spacer()
            Text("WINNICK.IO").font(.custom("Archivo-Bold", size: 22, relativeTo: .title2)).foregroundStyle(Theme.ink)
            Text("Post to your site, Bluesky, Mastodon and X at once.").font(.head(38, .largeTitle)).tracking(-1).foregroundStyle(Theme.ink).padding(.top, 14)
            Text("Sign in with your passkey, then tap Connect.").font(.text(18)).foregroundStyle(Theme.dim).padding(.top, 14)
            if let problem { Text(problem).font(.text(16)).foregroundStyle(Theme.accent).padding(.top, 18) }
            Button(busy ? "Connecting…" : "Sign In") { Task { await connect() } }
                .buttonStyle(MainButton()).disabled(busy).keyboardShortcut(.defaultAction).padding(.top, 30)
            Spacer()
        }
        .frame(maxWidth: 460, maxHeight: .infinity, alignment: .leading).padding(28)
        .frame(maxWidth: .infinity).background(Theme.bg)
    }

    private var device: String {
        #if os(macOS)
        Host.current().localizedName ?? "Mac"
        #else
        UIDevice.current.name
        #endif
    }

    private func connect() async {
        busy = true; problem = nil
        defer { busy = false }
        let state = UUID().uuidString
        let start = API.site.appending(path: "write").appending(queryItems: [.init(name: "app", value: device), .init(name: "state", value: state)])
        do {
            let back = try await web.authenticate(using: start, callback: .customScheme("winnickio"), additionalHeaderFields: [:])
            let q = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
            guard q.first(where: { $0.name == "state" })?.value == state, let token = q.first(where: { $0.name == "token" })?.value, token.hasPrefix("wio_") else {
                problem = "That didn’t connect. Try again."; return
            }
            library.connect(token)
        } catch ASWebAuthenticationSessionError.canceledLogin {
        } catch { problem = error.localizedDescription }
    }
}
