import Foundation
import Combine

/// Адрес API, к которому подключается приложение.
///
/// Приоритет: значение, сохранённое пользователем в приложении (UserDefaults) →
/// значение из Info.plist (API_BASE_URL, подставляется при сборке) → localhost.
///
/// Зачем это нужно: без Мака и Xcode адрес сервера не пересобрать под конкретный
/// туннель. Поэтому адрес можно ввести прямо на экране входа — и он сохранится.
enum ServerConfig {
    static let defaultsKey = "loveface.apiBaseURL"

    /// Адрес по умолчанию, «зашитый» в сборку (Info.plist: API_BASE_URL).
    static var bakedIn: URL {
        if let raw = Bundle.main.object(forInfoDictionaryKey: "API_BASE_URL") as? String,
           let url = normalize(raw) {
            return url
        }
        return URL(string: "http://localhost:3000")!
    }

    /// Действующий адрес: пользовательский, иначе зашитый.
    static var current: URL {
        if let raw = UserDefaults.standard.string(forKey: defaultsKey),
           let url = normalize(raw) {
            return url
        }
        return bakedIn
    }

    static var isCustom: Bool {
        UserDefaults.standard.string(forKey: defaultsKey) != nil
    }

    /// Сохраняет адрес (nil — сброс к зашитому) и применяет его к клиенту сразу.
    static func set(_ raw: String?) {
        if let raw, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            UserDefaults.standard.set(raw.trimmingCharacters(in: .whitespacesAndNewlines), forKey: defaultsKey)
        } else {
            UserDefaults.standard.removeObject(forKey: defaultsKey)
        }
        APIClient.shared.baseURL = current
    }

    /// Приводит ввод к корректному базовому URL:
    /// "host:3000", "https://host" , "host" → URL без хвостового слэша и без /api/v1.
    static func normalize(_ raw: String) -> URL? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if !s.lowercased().hasPrefix("http://") && !s.lowercased().hasPrefix("https://") {
            // https для внешних хостов, http для локальной сети/эмулятора.
            let hostPart = s.split(separator: "/").first.map(String.init) ?? s
            let hostOnly = hostPart.split(separator: ":").first.map(String.init) ?? hostPart
            let isLocal = hostOnly == "localhost" || hostOnly == "127.0.0.1"
                || hostOnly.hasPrefix("192.168.") || hostOnly.hasPrefix("10.")
                || hostOnly.hasSuffix(".local")
            s = (isLocal ? "http://" : "https://") + s
        }
        while s.hasSuffix("/") { s.removeLast() }
        // Пользователь может вставить адрес вместе с /api/v1 — отрезаем, клиент добавит сам.
        if s.lowercased().hasSuffix("/api/v1") { s = String(s.dropLast("/api/v1".count)) }
        guard let url = URL(string: s), url.host != nil else { return nil }
        return url
    }
}
