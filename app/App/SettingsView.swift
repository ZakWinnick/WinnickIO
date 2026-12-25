import SwiftUI

struct SettingsView: View {
    @Environment(Library.self) private var library
    @Environment(Navigator.self) private var nav
    @Environment(\.dismiss) private var dismiss
    @State private var leaving = false

    var body: some View {
        @Bindable var library = library
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                heading("New Posts Also Go To")
                Card {
                    ForEach(Service.allCases) { s in
                        ServiceToggle(service: s, detail: library.accounts.map { $0[s].connected ? "@" + ($0[s].handle ?? "") : "Not Connected" }, on: Binding(
                            get: { usual.contains(s) }, set: { on in if on { usual.insert(s) } else { usual.remove(s) }; library.usualServices = usual }
                        ))
                    }
                }
                heading("Accounts").padding(.top, 14)
                Card {
                    Link(destination: API.site.appending(path: "write").appending(queryItems: [.init(name: "tab", value: "settings")])) {
                        HStack { Text("Manage on winnick.io"); Spacer(); Image(systemName: "arrow.up.right").font(.system(size: 13, weight: .semibold)) }.font(.text(16)).foregroundStyle(Theme.link).contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    Button { leaving = true } label: { Text("Disconnect This Device").font(.text(16)).foregroundStyle(Theme.accent).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect) }.buttonStyle(.plain)
                }
                Text("Version \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "") (\(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""))")
                    .font(.text(14, .regular, .footnote)).foregroundStyle(Theme.dim).padding(.top, 10).padding(.horizontal, 4)
            }
            .padding(20)
        }
        .background(Theme.bg).navigationTitle("Settings")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        #endif
        .onAppear { usual = library.usualServices }
        .confirmationDialog("Disconnect This Device?", isPresented: $leaving, titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { nav.open = nil; library.disconnect(); dismiss() }
        } message: { Text("Drafts on this device stay here. Sign in again to keep posting.") }
    }
    @State private var usual: Set<Service> = []
    private func heading(_ t: String) -> some View { Text(t).font(.head(18, .headline)).foregroundStyle(Theme.ink).padding(.horizontal, 4) }
}
