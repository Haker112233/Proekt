import Foundation
import CryptoKit

/// Настройки владельца приложения.
///
/// Доступ к админ-панели есть только у номера владельца (+79834514458) и только
/// после ввода пароля (по умолчанию 0000, владелец может задать любой).
/// Пароль хранится хешем SHA-256 с солью в Keychain.
enum AdminSettings {
    private static let defaults = UserDefaults.standard

    // MARK: Владелец

    /// Уникальный номер владельца: только с него открывается админ-панель.
    static let ownerPhone = "+79834514458"
    /// ID разработчика и роль «первый и главный».
    static let ownerDeveloperID = 1
    static let ownerName = "Владелец LoveFace"

    static func isOwner(_ phone: String) -> Bool {
        PhoneValidator.normalize(phone) == PhoneValidator.normalize(ownerPhone)
    }

    // MARK: Пароль админки

    /// Пароль по умолчанию при первом запуске (сменить в админке).
    /// Пароль может быть любым: цифры, буквы, символы — ограничений нет.
    static let defaultAdminPassword = "0000"

    static var hasAdminPassword: Bool {
        SecureStore.get(SecureStore.adminPIN) != nil
    }

    static func setAdminPassword(_ password: String) {
        SecureStore.set(AdminPassword.hash(password), for: SecureStore.adminPIN)
    }

    static func checkAdminPassword(_ password: String) -> Bool {
        guard let stored = SecureStore.get(SecureStore.adminPIN) else { return false }
        return stored == AdminPassword.hash(password)
    }

    static func ensureDefaultPassword() {
        if !hasAdminPassword { setAdminPassword(defaultAdminPassword) }
    }

    // MARK: Контент и параметры

    /// Загружать демо-анкеты, чтобы лента не пустовала до подключения сервера.
    static var samplesEnabled: Bool {
        get {
            if defaults.object(forKey: "admin.samples") == nil { return true }
            return defaults.bool(forKey: "admin.samples")
        }
        set { defaults.set(newValue, forKey: "admin.samples") }
    }

    /// Адрес API, когда появится сервер.
    static var apiBaseURL: String {
        get { SecureStore.get(SecureStore.apiBaseURL) ?? "" }
        set { SecureStore.set(newValue, for: SecureStore.apiBaseURL) }
    }

    /// Минимальный возраст (по умолчанию 18).
    static var minimumAge: Int {
        get { defaults.object(forKey: "admin.minAge") == nil ? 18 : defaults.integer(forKey: "admin.minAge") }
        set { defaults.set(newValue, forKey: "admin.minAge") }
    }

    /// Радиус поиска по умолчанию для новых анкет (км).
    static var defaultRadiusKm: Int {
        get { defaults.object(forKey: "admin.defaultRadius") == nil ? 50 : defaults.integer(forKey: "admin.defaultRadius") }
        set { defaults.set(newValue, forKey: "admin.defaultRadius") }
    }

    /// Официальная страница создателя — единственный контакт приложения.
    /// Привязана к номеру владельца +79834514458, другие номера не подставляются.
    static let officialPage = "loveface.app/@loveface"
    static let officialPhone = "+7 983 451-44-58"

    /// Старое поле оставлено только для совместимости данных.
    static var supportContact: String {
        get { defaults.string(forKey: "admin.support") ?? officialPage }
        set { defaults.set(newValue, forKey: "admin.support") }
    }

    // MARK: Помощник-нейросеть для разбора жалоб

    /// Провайдер ИИ: пусто — помощник выключен и работает встроенный разбор.
    static var aiProvider: String {
        get { defaults.string(forKey: "admin.ai.provider") ?? "openai" }
        set { defaults.set(newValue, forKey: "admin.ai.provider") }
    }

    /// Ключ API нейросети (хранится в Keychain).
    static var aiToken: String {
        get { SecureStore.get(SecureStore.aiToken) ?? "" }
        set { SecureStore.set(newValue, for: SecureStore.aiToken) }
    }

    static var aiModel: String {
        get { defaults.string(forKey: "admin.ai.model") ?? "gpt-4o-mini" }
        set { defaults.set(newValue, forKey: "admin.ai.model") }
    }

    /// Человеческий адрес API для выбранного провайдера.
    static var aiEndpoint: URL? {
        switch aiProvider {
        case "openai": return URL(string: "https://api.openai.com/v1/chat/completions")
        case "deepseek": return URL(string: "https://api.deepseek.com/chat/completions")
        default: return nil
        }
    }

    static var smsSummary: String {
        let config = SMSService.config()
        if config.provider == .none { return "только локальный код" }
        if config.token.isEmpty { return "\(config.provider.title): ключ не задан" }
        return "\(config.provider.title): ключ задан"
    }

    /// Доступ в админку не сбрасывается при удалении аккаунта:
    /// пароль и ключи живут в Keychain отдельно от пользовательских данных.
    static func keepAdminAccess() {}
}

/// Хеширование пароля: SHA-256 с солью.
enum AdminPassword {
    private static let salt = "loveface.owner.salt.v1"

    static func hash(_ password: String) -> String {
        let data = Data((salt + password).utf8)
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    /// Единственное ограничение — непустой пароль. Всё остальное (цифры, буквы,
    /// символы, длина, пробелы) разрешено: пароль задаёт владелец.
    static func validate(_ password: String) -> String? {
        if password.isEmpty { return "Пароль не может быть пустым" }
        return nil
    }
}
