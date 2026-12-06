import Foundation
import Security

/// Хранилище чувствительных данных: сессия, ключи SMS-шлюза, доступ в админку.
///
/// Пишем в Keychain, но держим копию в UserDefaults: в переподписанных сборках
/// (AltStore/Sideloadly) Keychain иногда отказывает с errSecMissingEntitlement,
/// и тогда аккаунт «терялся» сразу после ввода кода. Теперь код входа не теряется:
/// читаем из Keychain, а если там пусто — из резервного хранилища.
enum SecureStore {
    private static let service = "ru.loveface.app.secret"
    private static var lastKeychainStatus: OSStatus = errSecSuccess

    private static func fallbackKey(_ key: String) -> String { "secure.fallback.\(key)" }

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
        lastKeychainStatus = SecItemAdd(add as CFDictionary, nil)
        // Резервная копия — всегда, даже если Keychain сработал.
        UserDefaults.standard.set(value, forKey: fallbackKey(key))
    }

    /// Код последней операции с Keychain (для диагностики в админ-панели).
    static var keychainStatus: OSStatus { lastKeychainStatus }

    static func get(_ key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data, let value = String(data: data, encoding: .utf8) {
            return value
        }
        return UserDefaults.standard.string(forKey: fallbackKey(key))
    }

    static func remove(_ key: String) {
        UserDefaults.standard.removeObject(forKey: fallbackKey(key))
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
    static let aiToken = "ai.token"
}
