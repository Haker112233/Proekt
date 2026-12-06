import Foundation

/// Настройки, которые владелец приложения задаёт в админ-панели (скрытый раздел).
///
/// Здесь — всё, что потом переедет на сервер: адрес API, ключи SMS-шлюза,
/// режим демо-анкет, текст согласия, версия. Пароль админки хранится в Keychain.
enum AdminSettings {
    private static let defaults = UserDefaults.standard

    /// Загружать демо-анкеты (нужно, чтобы лента не была пустой без сервера).
    static var samplesEnabled: Bool {
        get {
            if defaults.object(forKey: "admin.samples") == nil { return true }
            return defaults.bool(forKey: "admin.samples")
        }
        set { defaults.set(newValue, forKey: "admin.samples") }
    }

    /// Адрес API, когда появится сервер (например https://api.loveface.ru).
    static var apiBaseURL: String {
        get { SecureStore.get(SecureStore.apiBaseURL) ?? "" }
        set { SecureStore.set(newValue, for: SecureStore.apiBaseURL) }
    }

    /// Пароль входа в админ-панель. По умолчанию — 2468, меняется внутри.
    static var adminPIN: String {
        get { SecureStore.get(SecureStore.adminPIN) ?? "2468" }
        set { SecureStore.set(newValue, for: SecureStore.adminPIN) }
    }

    /// Минимальный возраст (18+ по закону и правилам магазинов).
    static var minimumAge: Int {
        get { defaults.object(forKey: "admin.minAge") == nil ? 18 : defaults.integer(forKey: "admin.minAge") }
        set { defaults.set(newValue, forKey: "admin.minAge") }
    }

    static var supportContact: String {
        get { defaults.string(forKey: "admin.support") ?? "support@loveface.app" }
        set { defaults.set(newValue, forKey: "admin.support") }
    }

    /// Не сбрасывать доступ в админку при удалении аккаунта (чтобы владелец не потерял настройки).
    static func keepAdminAccess() {
        // Пароль и SMS-ключи остаются в Keychain; API-адрес тоже.
        // Сбрасываются только пользовательские данные через LocalStore.deleteAccount().
    }

    static var smsSummary: String {
        let config = SMSService.config()
        if config.provider == .none { return "Только локальный код" }
        if config.token.isEmpty { return "\(config.provider.title): нет ключа" }
        return "\(config.provider.title): ключ задан"
    }
}
