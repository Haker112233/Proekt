import Foundation
import Security

/// Хранение access/refresh токенов в Keychain (не в UserDefaults).
/// Токены не логируются. При выходе — очистка.
final class TokenStore {
    static let shared = TokenStore()

    private let service = "ru.loveface.app.tokens"
    private let accessKey = "access_token"
    private let refreshKey = "refresh_token"

    var accessToken: String? { read(accessKey) }
    var refreshToken: String? { read(refreshKey) }

    func save(access: String, refresh: String) {
        write(accessKey, access)
        write(refreshKey, refresh)
    }

    func updateAccess(_ token: String) {
        write(accessKey, token)
    }

    func clear() {
        delete(accessKey)
        delete(refreshKey)
    }

    // MARK: Keychain

    private func query(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
    }

    private func read(_ key: String) -> String? {
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func write(_ key: String, _ value: String) {
        let data = Data(value.utf8)
        let q = query(key)
        let attrs: [String: Any] = [kSecValueData as String: data]
        if SecItemUpdate(q as CFDictionary, attrs as CFDictionary) == errSecItemNotFound {
            var add = q
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    private func delete(_ key: String) {
        SecItemDelete(query(key) as CFDictionary)
    }
}
