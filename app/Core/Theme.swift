import SwiftUI

/// The site's colors and type.
enum Theme {
    static let bg = Color(hex: 0x141312)
    static let side = Color(hex: 0x1D1B1A)
    static let card = Color(hex: 0x24211F)
    static let raised = Color(hex: 0x2E2A27)
    static let line = Color(hex: 0x3A3632)
    static let ink = Color(hex: 0xF4EFE8)
    static let soft = Color(hex: 0xD6CFC5)
    static let dim = Color(hex: 0xBDB5AA)
    static let faint = Color(hex: 0x8F877C)
    static let accent = Color(hex: 0xF0763F)
    static let link = Color(hex: 0x9CC7EC)
}

extension Color {
    init(hex: UInt32) { self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255) }
}

extension Font {
    enum Weight4 { case regular, medium, semibold, bold }
    static func text(_ size: CGFloat, _ weight: Weight4 = .regular, _ style: TextStyle = .body) -> Font {
        let n = switch weight { case .regular: "Regular"; case .medium: "Medium"; case .semibold: "SemiBold"; case .bold: "Bold" }
        return .custom("Manrope-\(n)", size: size, relativeTo: style)
    }
    static func head(_ size: CGFloat, _ style: TextStyle = .title) -> Font { .custom("Archivo-SemiBold", size: size, relativeTo: style) }
}

/// A rounded group of rows with hairlines between them.
struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) {
            Group(subviews: content) { views in
                ForEach(views) { v in
                    v.frame(maxWidth: .infinity, minHeight: 52, alignment: .leading).padding(.horizontal, 16)
                    if v.id != views.last?.id { Rectangle().fill(Theme.line).frame(height: 1) }
                }
            }
        }
        .background(Theme.card, in: .rect(cornerRadius: 16))
    }
}

struct ServiceToggle: View {
    var service: Service
    var detail: String?
    @Binding var on: Bool
    var body: some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 1) {
                Text(service.name).font(.text(16)).foregroundStyle(Theme.ink)
                if let detail { Text(detail).font(.text(14, .regular, .footnote)).foregroundStyle(Theme.dim) }
            }
            .accessibilityHidden(true)
            Spacer(minLength: 0)
            Toggle(isOn: $on) { Text(service.name) }.labelsHidden().accessibilityValue(detail ?? "")
        }
        .toggleStyle(.switch).tint(Theme.accent).padding(.vertical, 6)
    }
}

/// A photo from the site or from this device.
struct Picture: View {
    var url: URL
    var alt: String
    var body: some View {
        Color.clear.overlay {
            AsyncImage(url: url, transaction: .init(animation: .easeOut(duration: 0.2))) { phase in
                switch phase {
                case .success(let i): i.resizable().scaledToFill()
                case .failure: Image(systemName: "photo").foregroundStyle(Theme.faint)
                default: Color.clear
                }
            }
        }
        .background(Theme.card).clipped().contentShape(.rect)
        .accessibilityElement().accessibilityLabel(alt.isEmpty ? "Photo" : alt).accessibilityAddTraits(.isImage)
    }
}
