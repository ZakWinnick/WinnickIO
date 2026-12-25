import Foundation

/// Finds the Markdown in a post, so it can be styled while it's typed.
/// The idea and the set of rules come from Micro.blog's RFHighlightingTextStorage (MIT). See CREDITS.md.
enum Highlight {
    enum Style: Equatable { case bold, italic, heading, quote, link, mark }
    struct Span: Equatable { var range: NSRange; var style: Style }

    private static func rx(_ p: String, _ o: NSRegularExpression.Options = []) -> NSRegularExpression { try! NSRegularExpression(pattern: p, options: o) }
    private static let link = rx(#"\[([^\[\]\n]+)\](\([^()\s]+\))"#)
    private static let bare = rx(#"https?://[^\s<>()\[\]]*[^\s<>()\[\].,;:!?'"’”]"#)
    private static let bold = rx(#"(\*\*|__)(?=\S)([^\n]+?)(?<=\S)\1"#)
    private static let italic = rx(#"(?<![\*_\w\\])([\*_])(?=[^\s\*_])([^\n\*_]+?)(?<=\S)\1(?![\*_\w])"#)
    private static let heading = rx(#"^(#{1,6} )(.+)$"#, .anchorsMatchLines)
    private static let quote = rx(#"^(>) ?.*$"#, .anchorsMatchLines)

    static func spans(_ text: String) -> [Span] {
        let all = NSRange(location: 0, length: (text as NSString).length)
        var out: [Span] = []
        var taken = IndexSet()
        func each(_ r: NSRegularExpression, _ body: (NSTextCheckingResult) -> Void) { for m in r.matches(in: text, range: all) { body(m) } }
        each(heading) { out += [.init(range: $0.range(at: 2), style: .heading), .init(range: $0.range(at: 1), style: .mark)] }
        each(quote) { out += [.init(range: $0.range, style: .quote), .init(range: $0.range(at: 1), style: .mark)] }
        // Addresses first: an underscore inside one isn't the start of italics.
        each(link) { m in
            let words = m.range(at: 1)
            out += [.init(range: words, style: .link), .init(range: NSRange(location: m.range.location, length: 1), style: .mark),
                    .init(range: NSRange(location: NSMaxRange(words), length: NSMaxRange(m.range) - NSMaxRange(words)), style: .mark)]
            taken.insert(integersIn: Range(m.range(at: 2))!)
        }
        each(bare) { m in
            guard !taken.contains(m.range.location) else { return }
            out.append(.init(range: m.range, style: .link))
            taken.insert(integersIn: Range(m.range)!)
        }
        for (r, style) in [(bold, Style.bold), (italic, .italic)] {
            each(r) { m in
                guard !taken.intersects(integersIn: Range(m.range(at: 1))!) else { return }
                let inner = m.range(at: 2)
                out += [.init(range: inner, style: style), .init(range: m.range(at: 1), style: .mark), .init(range: NSRange(location: NSMaxRange(inner), length: m.range(at: 1).length), style: .mark)]
            }
        }
        return out
    }

    /// A web address on its own, such as one just copied.
    static func address(_ s: String?) -> String? {
        guard let s = s?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
        let all = NSRange(location: 0, length: (s as NSString).length)
        return bare.firstMatch(in: s, range: all)?.range == all ? s : nil
    }
}
