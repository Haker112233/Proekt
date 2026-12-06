import Foundation
import Security

/// Хранилище чувствительных данных: сессия, ключи SMS-шлюза, доступ в админку.
/// Keychain, без логирования значений.
enum SecureStore {
    private static let service = "ru.loveface.app.secret"

    static func set(_ value: String?, for key: String) {
        guard let value, !value.isEmpty else { remove(key); return }
        let data = Data(value.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func get(_ key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func remove(_ key: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
    }

    // Ключи
    static let sessionUser = "session.user"
    static let verifiedPhone = "session.phone"
    static let smsProvider = "sms.provider"
    static let smsToken = "sms.token"
    static let smsFrom = "sms.from"
    static let adminPIN = "admin.pin"
    static let apiBaseURL = "api.baseurl"
}
