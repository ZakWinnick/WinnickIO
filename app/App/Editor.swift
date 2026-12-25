import SwiftUI
import UniformTypeIdentifiers

#if os(iOS)
import UIKit
typealias PlatformFont = UIFont
typealias PlatformColor = UIColor
#else
import AppKit
typealias PlatformFont = NSFont
typealias PlatformColor = NSColor
#endif

/// Lets the buttons around the editor act on the chosen words.
@MainActor final class EditorHandle {
    #if os(iOS)
    weak var view: PostTextView?
    #else
    weak var view: PostTextView?
    #endif
    var hasSelection: Bool { (view?.chosen.length ?? 0) > 0 }
    func wrap(_ before: String, _ after: String) { view?.wrap(before, after) }
    func focus() { view?.takeFocus() }
}

/// The styles Markdown gets while it's typed.
enum EditorStyle {
    private static func font(_ name: String, _ size: CGFloat) -> PlatformFont {
        let f = PlatformFont(name: name, size: size) ?? .systemFont(ofSize: size)
        #if os(iOS)
        return UIFontMetrics(forTextStyle: .body).scaledFont(for: f)
        #else
        return f
        #endif
    }
    static var base: [NSAttributedString.Key: Any] {
        let p = NSMutableParagraphStyle()
        p.lineSpacing = 5
        return [.font: font("Manrope-Regular", 19), .foregroundColor: PlatformColor(Theme.ink), .paragraphStyle: p]
    }
    @MainActor static func apply(to s: NSTextStorage) {
        let all = NSRange(location: 0, length: s.length)
        s.beginEditing()
        s.setAttributes(base, range: all)
        for span in Highlight.spans(s.string) where NSMaxRange(span.range) <= s.length {
            switch span.style {
            case .bold: s.addAttribute(.font, value: font("Manrope-Bold", 19), range: span.range)
            case .italic: s.addAttribute(.obliqueness, value: 0.2, range: span.range)
            case .heading: s.addAttribute(.font, value: font("Archivo-SemiBold", 22), range: span.range)
            case .quote: s.addAttribute(.foregroundColor, value: PlatformColor(Theme.soft), range: span.range)
            case .link: s.addAttribute(.foregroundColor, value: PlatformColor(Theme.link), range: span.range)
            case .mark: s.addAttribute(.foregroundColor, value: PlatformColor(Theme.faint), range: span.range)
            }
        }
        s.endEditing()
    }
}

#if os(iOS)
final class PostTextView: UITextView {
    var gotPhotos: ([PhotoSource]) -> Void = { _ in }
    var chosen: NSRange { selectedRange }

    func wrap(_ before: String, _ after: String) {
        let r = selectedRange
        let words = (text as NSString).substring(with: r)
        guard let start = position(from: beginningOfDocument, offset: r.location), let end = position(from: start, offset: r.length), let range = textRange(from: start, to: end) else { return }
        replace(range, withText: before + words + after) // Goes through undo.
        selectedRange = NSRange(location: r.location + (before as NSString).length + (r.length == 0 ? 0 : r.length + (after as NSString).length), length: 0)
        delegate?.textViewDidChange?(self)
        takeFocus()
    }
    func takeFocus() { becomeFirstResponder() }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), UIPasteboard.general.hasImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }
    /// A pasted photo joins the post. An address pasted over words turns them into a link.
    override func paste(_ sender: Any?) {
        let board = UIPasteboard.general
        if board.hasImages, !board.hasStrings {
            let found = board.itemProviders.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
            gotPhotos(found.map { p in
                nonisolated(unsafe) let p = p
                return .data {
                    try await withCheckedThrowingContinuation { done in
                        _ = p.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { d, e in
                            if let d { done.resume(returning: d) } else { done.resume(throwing: e ?? Prepared.Unreadable()) }
                        }
                    }
                }
            })
        } else if selectedRange.length > 0, board.hasURLs || board.hasStrings, let u = Highlight.address(board.string ?? board.url?.absoluteString) {
            wrap("[", "](\(u))")
        } else { super.paste(sender) }
    }
}

struct PostEditor: UIViewRepresentable {
    @Binding var text: String
    var handle: EditorHandle
    var startWriting: Bool
    var gotPhotos: ([PhotoSource]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> PostTextView {
        let v = PostTextView()
        v.backgroundColor = .clear
        v.isScrollEnabled = false
        v.textContainerInset = .zero
        v.textContainer.lineFragmentPadding = 0
        v.tintColor = UIColor(Theme.accent)
        v.keyboardAppearance = .dark
        v.accessibilityLabel = "Post"
        v.typingAttributes = EditorStyle.base
        v.text = text
        EditorStyle.apply(to: v.textStorage)
        v.delegate = context.coordinator
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        handle.view = v
        if startWriting { DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { v.takeFocus() } }
        return v
    }
    func updateUIView(_ v: PostTextView, context: Context) {
        context.coordinator.parent = self
        v.gotPhotos = gotPhotos
        if v.text != text, v.markedTextRange == nil {
            v.text = text
            EditorStyle.apply(to: v.textStorage)
        }
    }
    func sizeThatFits(_ p: ProposedViewSize, uiView: PostTextView, context: Context) -> CGSize? {
        guard let w = p.width, w > 0, w < .infinity else { return nil }
        return CGSize(width: w, height: max(120, uiView.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude)).height.rounded(.up)))
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: PostEditor
        init(_ p: PostEditor) { parent = p }
        func textViewDidChange(_ v: UITextView) {
            // Half-typed characters, as in Japanese, are left alone until they're finished.
            if v.markedTextRange == nil {
                let r = v.selectedRange
                EditorStyle.apply(to: v.textStorage)
                v.selectedRange = r
                v.typingAttributes = EditorStyle.base
            }
            if parent.text != v.text { parent.text = v.text }
        }
        /// Keeps the cursor above the keyboard while the page scrolls around it.
        func textViewDidChangeSelection(_ v: UITextView) {
            guard v.isFirstResponder, let end = v.selectedTextRange?.end else { return }
            DispatchQueue.main.async {
                var s = v.superview
                while let x = s, !(x is UIScrollView) { s = x.superview }
                guard let scroll = s as? UIScrollView else { return }
                scroll.scrollRectToVisible(v.convert(v.caretRect(for: end), to: scroll).insetBy(dx: 0, dy: -36), animated: false)
            }
        }
    }
}
#else
final class PostTextView: NSTextView {
    var gotPhotos: ([PhotoSource]) -> Void = { _ in }
    var chosen: NSRange { selectedRange() }

    func wrap(_ before: String, _ after: String) {
        let r = selectedRange()
        let words = (string as NSString).substring(with: r)
        insertText(before + words + after, replacementRange: r) // Goes through undo.
        setSelectedRange(NSRange(location: r.location + (before as NSString).length + (r.length == 0 ? 0 : r.length + (after as NSString).length), length: 0))
        takeFocus()
    }
    func takeFocus() { window?.makeFirstResponder(self) }

    override var readablePasteboardTypes: [NSPasteboard.PasteboardType] { [.string, .fileURL, .png, .tiff, .init(UTType.jpeg.identifier), .init(UTType.heic.identifier)] }
    /// A pasted photo joins the post. An address pasted over words turns them into a link.
    override func paste(_ sender: Any?) {
        let board = NSPasteboard.general
        let files = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true, .urlReadingContentsConformToTypes: [UTType.image.identifier]]) as? [URL] ?? []
        if !files.isEmpty { return gotPhotos(files.map(PhotoSource.file)) }
        if board.string(forType: .string) == nil {
            for type in [NSPasteboard.PasteboardType(UTType.heic.identifier), .init(UTType.jpeg.identifier), .png, .tiff] {
                if let d = board.data(forType: type) { return gotPhotos([.data { d }]) }
            }
        }
        if selectedRange().length > 0, let u = Highlight.address(board.string(forType: .string)) { return wrap("[", "](\(u))") }
        pasteAsPlainText(sender)
    }
    // Photos dropped on the words belong to the whole page.
    override var acceptableDragTypes: [NSPasteboard.PasteboardType] { [.string] }
}

struct PostEditor: NSViewRepresentable {
    @Binding var text: String
    var handle: EditorHandle
    var startWriting: Bool
    var gotPhotos: ([PhotoSource]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> PostTextView {
        let storage = NSTextStorage(), layout = NSLayoutManager(), box = NSTextContainer(size: NSSize(width: 600, height: CGFloat.greatestFiniteMagnitude))
        box.widthTracksTextView = true
        box.lineFragmentPadding = 0
        storage.addLayoutManager(layout)
        layout.addTextContainer(box)
        let v = PostTextView(frame: .zero, textContainer: box)
        context.coordinator.storage = storage
        v.isRichText = false
        v.allowsUndo = true
        v.drawsBackground = false
        v.isVerticallyResizable = true
        v.textContainerInset = .zero
        v.insertionPointColor = NSColor(Theme.accent)
        v.isAutomaticLinkDetectionEnabled = false
        v.typingAttributes = EditorStyle.base
        v.setAccessibilityLabel("Post")
        v.string = text
        EditorStyle.apply(to: storage)
        v.delegate = context.coordinator
        handle.view = v
        if startWriting { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { v.takeFocus() } }
        return v
    }
    func updateNSView(_ v: PostTextView, context: Context) {
        context.coordinator.parent = self
        v.gotPhotos = gotPhotos
        if v.string != text, !v.hasMarkedText() {
            v.string = text
            if let s = v.textStorage { EditorStyle.apply(to: s) }
        }
    }
    func sizeThatFits(_ p: ProposedViewSize, nsView v: PostTextView, context: Context) -> CGSize? {
        guard let w = p.width, w > 0, w < .infinity, let layout = v.layoutManager, let box = v.textContainer else { return nil }
        if box.size.width != w { box.size = NSSize(width: w, height: .greatestFiniteMagnitude) }
        layout.ensureLayout(for: box)
        return CGSize(width: w, height: max(120, layout.usedRect(for: box).height.rounded(.up) + 6))
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: PostEditor
        var storage: NSTextStorage?
        init(_ p: PostEditor) { parent = p }
        func textDidChange(_ n: Notification) {
            guard let v = n.object as? PostTextView else { return }
            if !v.hasMarkedText(), let s = v.textStorage {
                EditorStyle.apply(to: s)
                v.typingAttributes = EditorStyle.base
            }
            if parent.text != v.string { parent.text = v.string }
        }
    }
}
#endif
