import Foundation

/// Регистрация и вход по номеру телефона с кодом из SMS.
///
/// Правила (как в рабочих приложениях знакомств):
/// — один номер = один аккаунт;
/// — код живёт 5 минут, 5 попыток ввода, повторная отправка — не чаще 60 секунд;
/// — код не показывается на экране, если SMS-шлюз настроен;
/// — номер подтверждён, пока сессия жива (сбрасывается при удалении аккаунта и выходе).
@Observable
final class AuthService {
    struct PendingCode {
        let phone: String
        let code: String
        let expiresAt: Date
        let sentAt: Date
        var attemptsLeft: Int
    }

    static let shared = AuthService()

    /// Подтверждённый номер — состояние в памяти, его видит SwiftUI.
    /// (Раньше телефон читался только из Keychain, поэтому после ввода кода
    /// экран не обновлялся и приложение «возвращало» на вход — это и ломало вход.)
    private(set) var verifiedPhone: String?

    let codeLifetime: TimeInterval = 300
    let resendCooldown: TimeInterval = 60
    let maxAttempts = 5

    var pending: PendingCode?
    /// Последняя ошибка отправки SMS (например, шлюз не настроен) — показывается пользователю.
    var lastDeliveryNote: String?
    /// Код для показа на экране, когда шлюз недоступен (dev-режим без сервера).
    var fallbackCode: String?

    private init() {
        let stored = SecureStore.get(SecureStore.verifiedPhone)
        verifiedPhone = (stored?.isEmpty == false) ? stored : nil
    }

    var isPhoneVerified: Bool { verifiedPhone != nil }

    func markVerified(_ phone: String) {
        verifiedPhone = phone
        SecureStore.set(phone, for: SecureStore.verifiedPhone)
    }

    func clearVerification() {
        verifiedPhone = nil
        SecureStore.remove(SecureStore.verifiedPhone)
    }

    var canResendIn: Int {
        guard let pending else { return 0 }
        let elapsed = Date().timeIntervalSince(pending.sentAt)
        return max(0, Int(ceil(resendCooldown - elapsed)))
    }

    /// Запрос кода: валидирует номер, проверяет частоту и отправляет SMS.
    func requestCode(phone rawPhone: String) async throws {
        let phone = PhoneValidator.normalize(rawPhone)
        guard PhoneValidator.isValid(phone) else { throw AuthError.phoneInvalid }
        if let pending, pending.phone == phone, Date().timeIntervalSince(pending.sentAt) < resendCooldown {
            throw AuthError.tooSoon(seconds: canResendIn)
        }
        // Номер занят только если анкета принадлежит ДРУГОМУ номеру.
        // Тот же номер после выхода — это обычный повторный вход.
        if let profile = LocalStore.shared.profile,
           !profile.phone.isEmpty,
           PhoneValidator.normalize(profile.phone) != phone {
            throw AuthError.phoneBusy
        }
        let code = String(format: "%06d", Int.random(in: 0...999_999))
        pending = PendingCode(phone: phone, code: code, expiresAt: Date().addingTimeInterval(codeLifetime), sentAt: Date(), attemptsLeft: maxAttempts)
        lastDeliveryNote = nil
        fallbackCode = nil

        // Отправляем реально, если шлюз настроен; иначе показываем код на экране.
        let failure = await SMSService.send(code: code, to: phone)
        if let failure {
            fallbackCode = code
            lastDeliveryNote = "\(failure). Код показан на экране — его можно ввести для входа."
        }
    }

    /// Проверка кода. Возвращает true, если подтверждён.
    func verify(_ input: String) throws {
        guard var pending else { throw AuthError.noPending }
        guard Date() < pending.expiresAt else {
            self.pending = nil
            throw AuthError.expired
        }
        guard pending.attemptsLeft > 0 else {
            self.pending = nil
            throw AuthError.tooManyAttempts
        }
        let digits = input.filter(\.isNumber)
        guard digits == pending.code else {
            pending.attemptsLeft -= 1
            self.pending = pending
            if pending.attemptsLeft == 0 { self.pending = nil }
            throw AuthError.codeWrong(attemptsLeft: pending.attemptsLeft)
        }
        markVerified(pending.phone)
        self.pending = nil
        fallbackCode = nil
    }

    func cancel() {
        pending = nil
        fallbackCode = nil
        lastDeliveryNote = nil
    }
}

enum AuthError: LocalizedError {
    case phoneInvalid
    case tooSoon(seconds: Int)
    case phoneBusy
    case noPending
    case expired
    case tooManyAttempts
    case codeWrong(attemptsLeft: Int)
    case emailInvalid

    var errorDescription: String? {
        switch self {
        case .phoneInvalid: return "Введите номер в формате +7 999 123-45-67"
        case .tooSoon(let seconds): return "Новый код можно запросить через \(seconds) с"
        case .phoneBusy: return "На этом телефоне уже есть аккаунт. Выйдите из текущего, чтобы создать новый."
        case .noPending: return "Код не запрошен — нажмите «Получить код»"
        case .expired: return "Код истёк. Запросите новый."
        case .tooManyAttempts: return "Слишком много попыток. Запросите новый код."
        case .codeWrong(let left): return "Неверный код. Осталось попыток: \(left)"
        case .emailInvalid: return "Некорректный адрес почты"
        }
    }
}

enum PhoneValidator {
    /// Код страны → длина национального номера. Нужно, чтобы не «додумывать»
    /// российский код за человека из Германии (дефолт 10 цифр у них тоже бывает).
    static let countries: [(code: String, length: Int, title: String)] = [
        ("7", 10, "Россия / Казахстан"),
        ("375", 9, "Беларусь"),
        ("380", 9, "Украина"),
        ("49", 10, "Германия"),
        ("972", 9, "Израиль"),
        ("995", 9, "Грузия"),
        ("374", 8, "Армения"),
        ("994", 9, "Азербайджан"),
        ("373", 8, "Молдова"),
        ("1", 10, "США / Канада"),
        ("44", 10, "Великобритания"),
        ("90", 10, "Турция"),
        ("971", 9, "ОАЭ"),
        ("998", 9, "Узбекистан")
    ]

    /// Приводит ввод к E.164: +<код><номер>. 10 цифр без кода = Россия.
    static func normalize(_ raw: String) -> String {
        var digits = raw.filter(\.isNumber)
        if digits.hasPrefix("00") { digits = String(digits.dropFirst(2)) }
        if digits.count == 11, digits.hasPrefix("8") {
            return "+7" + digits.dropFirst()
        }
        if digits.count == 10 {
            return "+7" + digits
        }
        for country in countries {
            if digits.hasPrefix(country.code), digits.count == country.code.count + country.length {
                return "+" + digits
            }
        }
        return "+" + digits
    }

    static func isValid(_ raw: String) -> Bool {
        let phone = normalize(raw)
        let digits = phone.filter(\.isNumber)
        for country in countries {
            if digits.hasPrefix(country.code), digits.count == country.code.count + country.length {
                return true
            }
        }
        // Любой другой зарубежный номер: международный формат 11–15 цифр.
        return digits.count >= 11 && digits.count <= 15
    }

    /// Красивый вывод: +7 999 123-45-67
    static func formatted(_ raw: String) -> String {
        let digits = normalize(raw).filter(\.isNumber)
        guard digits.count == 11 else { return raw }
        let a = digits.prefix(1)
        let b = digits.dropFirst().prefix(3)
        let c = digits.dropFirst(4).prefix(3)
        let d = digits.dropFirst(7).prefix(2)
        let e = digits.dropFirst(9).prefix(2)
        return "+\(a) \(b) \(c)-\(d)-\(e)"
    }
}
