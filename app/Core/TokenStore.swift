import Foundation
import Security

/// This device's key to the site, in the Keychain. On iPhone and iPad the share sheet can read it too.
enum TokenStore {
    private static var query: [CFString: Any] {
        var q: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "winnick.io", kSecAttrAccount: "token", kSecUseDataProtectionKeychain: true]
        #if os(iOS)
        q[kSecAttrAccessGroup] = DraftFiles.group
        #endif
        return q
    }

    static func read() -> String? {
        var q = query
        q[kSecReturnData] = true
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    @discardableResult static func write(_ token: String?) -> Bool {
        SecItemDelete(query as CFDictionary)
        guard let token else { return true }
        var q = query
        q[kSecValueData] = Data(token.utf8)
        q[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
}
