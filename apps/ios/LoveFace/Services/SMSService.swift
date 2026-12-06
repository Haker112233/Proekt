import Foundation

/// Канал отправки SMS-кода. Провайдер и ключ задаются в админ-панели —
/// после подключения сервера сюда же добавится серверный канал.
enum SMSProvider: String, Codable, CaseIterable, Identifiable {
    case automatic, smsru, twilio, none
    var id: String { rawValue }

    var title: String {
        switch self {
        case .automatic: return "Автоматически"
        case .smsru: return "SMS.RU"
        case .twilio: return "Twilio"
        case .none: return "Только локально"
        }
    }

    var hint: String {
        switch self {
        case .automatic: return "Пробует настроенный провайдер, иначе показывает код на экране."
        case .smsru: return "Нужен api_id из личного кабинета sms.ru."
        case .twilio: return "Нужны Account SID и Auth Token (вставляются через пробел)."
        case .none: return "Код не отправляется по сети — показывается на экране."
        }
    }
}

enum SMSError: LocalizedError {
    case notConfigured
    case rejected(String)
    case network

    var errorDescription: String? {
        switch self {
        case .notConfigured: return "SMS-шлюз не настроен: код показан на экране."
        case .rejected(let reason): return "SMS не отправлена: \(reason)"
        case .network: return "Нет доступа к SMS-шлюзу: код показан на экране."
        }
    }
}

/// Отправка кода подтверждения.
///
/// В текущей сборке провайдер настраивается прямо в приложении (админ-панель),
/// ключи лежат в Keychain. После подключения сервера канал переключается на
/// backend: интерфейс вызова не меняется.
struct SMSService {
    static func config() -> (provider: SMSProvider, token: String, from: String) {
        let raw = SecureStore.get(SecureStore.smsProvider) ?? SMSProvider.automatic.rawValue
        return (
            SMSProvider(rawValue: raw) ?? .automatic,
            SecureStore.get(SecureStore.smsToken) ?? "",
            SecureStore.get(SecureStore.smsFrom) ?? ""
        )
    }

    /// Отправляет код. Возвращает nil, если код нужно показать на экране
    /// (провайдер не настроен или недоступен) — приложение при этом работает.
    static func send(code: String, to phone: String) async -> String? {
        let (provider, token, from) = config()
        switch provider {
        case .none:
            return "SMS-шлюз не настроен"
        case .automatic:
            // Пробуем любой настроенный провайдер.
            if !token.isEmpty {
                if let error = await tryAll(code: code, phone: phone, token: token, from: from) {
                    return error
                }
                return nil
            }
            return "SMS-шлюз не настроен"
        case .smsru:
            guard !token.isEmpty else { return "Нет api_id" }
            return await sendSMSRU(code: code, phone: phone, apiID: token, from: from)
        case .twilio:
            guard !token.isEmpty else { return "Нет ключа Twilio" }
            return await sendTwilio(code: code, phone: phone, key: token, from: from)
        }
    }

    private static func tryAll(code: String, phone: String, token: String, from: String) async -> String? {
        if let error = await sendSMSRU(code: code, phone: phone, apiID: token, from: from) {
            if let second = await sendTwilio(code: code, phone: phone, key: token, from: from) {
                return "\(error); \(second)"
            }
        }
        return nil
    }

    // MARK: SMS.RU

    private static func sendSMSRU(code: String, phone: String, apiID: String, from: String) async -> String? {
        let digits = phone.filter(\.isNumber)
        guard var comps = URLComponents(string: "https://sms.ru/sms/send") else { return "Адрес шлюза" }
        var items = [
            URLQueryItem(name: "api_id", value: apiID),
            URLQueryItem(name: "to", value: digits),
            URLQueryItem(name: "msg", value: "LoveFace: код подтверждения \(code). Никому не сообщайте."),
            URLQueryItem(name: "json", value: "1")
        ]
        if !from.isEmpty { items.append(URLQueryItem(name: "from", value: from)) }
        comps.queryItems = items
        guard let url = comps.url else { return "Адрес шлюза" }
        do {
            let (data, response) = try await URLSession.shared.data(from: url)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return "HTTP-ошибка шлюза" }
            let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let status = json?["status"] as? String
            if status == "OK" {
                if let sms = json?["sms"] as? [String: Any],
                   let one = sms.values.first as? [String: Any],
                   let smsStatus = one["status"] as? String, smsStatus != "OK" {
                    return (one["status_text"] as? String) ?? "код \(smsStatus)"
                }
                return nil
            }
            return (json?["status_text"] as? String) ?? (status ?? "отказ")
        } catch {
            return "нет сети до шлюза"
        }
    }

    // MARK: Twilio (REST API, обычный URLSession — SDK не нужен)

    private static func sendTwilio(code: String, phone: String, key: String, from: String) async -> String? {
        let parts = key.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2, !from.isEmpty else { return "ключ Twilio: SID:Token и номер отправителя" }
        guard var comps = URLComponents(string: "https://api.twilio.com/2010-04-01/Accounts/\(parts[0])/Messages.json")
        else { return "адрес Twilio" }
        comps.queryItems = [
            URLQueryItem(name: "To", value: phone),
            URLQueryItem(name: "From", value: from),
            URLQueryItem(name: "Body", value: "LoveFace: код подтверждения \(code)")
        ]
        guard let url = comps.url else { return "адрес Twilio" }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        let auth = Data("\(parts[0]):\(parts[1])".utf8).base64EncodedString()
        request.setValue("Basic \(auth)", forHTTPHeaderField: "Authorization")
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else { return "ответ Twilio" }
            if (200..<300).contains(http.statusCode) { return nil }
            let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            return (json?["message"] as? String) ?? "HTTP \(http.statusCode)"
        } catch {
            return "нет сети до Twilio"
        }
    }
}
