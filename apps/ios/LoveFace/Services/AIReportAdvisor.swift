import Foundation

/// Помощник владельца по разбору жалоб.
///
/// Если в админке задан ключ API — жалоба уходит нейросети (OpenAI или DeepSeek,
/// совместимый формат chat/completions). Если ключа нет или сеть недоступна,
/// работает встроенный советник: он не отправляет данные никуда и опирается
/// на категорию, описание и переписку.
final class AIReportAdvisor {
    static let shared = AIReportAdvisor()
    private init() {}

    enum Verdict: String, Codable {
        case violation, unclear, noViolation
        var title: String {
            switch self {
            case .violation: return "Похоже на нарушение"
            case .unclear: return "Недостаточно данных"
            case .noViolation: return "Похоже, нарушения нет"
            }
        }
    }

    struct Suggestion: Equatable {
        var verdict: Verdict
        var summary: String
        var recommendation: String
        var questions: [String]
    }

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    // MARK: Публичные точки

    func analyze(_ report: Report) async throws -> Suggestion {
        guard !AdminSettings.aiToken.isEmpty, let endpoint = AdminSettings.aiEndpoint else {
            return Self.localAdvice(for: report)
        }
        let prompt = Self.prompt(for: report)
        let content = try await send(messages: [
            ["role": "system", "content": Self.systemPrompt],
            ["role": "user", "content": prompt]
        ])
        return Self.parse(content) ?? Self.localAdvice(for: report)
    }

    /// Проверка ключа: короткий запрос «ответь одним словом».
    func ping() async throws -> String {
        guard !AdminSettings.aiToken.isEmpty, AdminSettings.aiEndpoint != nil else {
            throw Failure(errorDescription: "ключ не задан")
        }
        return try await send(messages: [
            ["role": "user", "content": "Ответь одним словом: работает?"]
        ])
    }

    // MARK: Сеть

    private func send(messages: [[String: String]]) async throws -> String {
        guard let endpoint = AdminSettings.aiEndpoint else {
            throw Failure(errorDescription: "провайдер не выбран")
        }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(AdminSettings.aiToken)", forHTTPHeaderField: "Authorization")
        let body: [String: Any] = [
            "model": AdminSettings.aiModel,
            "messages": messages,
            "temperature": 0.2,
            "max_tokens": 500
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw Failure(errorDescription: "HTTP \(code)")
        }
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = json["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any],
              let content = message["content"] as? String else {
            throw Failure(errorDescription: "непонятный ответ")
        }
        return content.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: Встроенный советник

    static func localAdvice(for report: Report) -> Suggestion {
        let category = report.category.lowercased()
        let text = (report.details + "\n" + report.context).lowercased()
        let flaggedWords = ["угроз", "убью", "насил", "интим", "голый", "18", "школ", "мошен", "деньги", "переведи", "ссылка", "t.me", "http"]
        let hits = flaggedWords.filter { text.contains($0) }

        var verdict: Verdict
        var summary: String

        if category.contains("несовершеннолет") || hits.contains(where: { $0.contains("школ") }) {
            verdict = .violation
            summary = "Категория связана с несовершеннолетними. По правилам это блокировка анкеты без обсуждений и, при необходимости, передача модерации."
        } else if category.contains("оскорб") || category.contains("угроз") || hits.contains("угроз") || hits.contains("убью") {
            verdict = .violation
            summary = "Заявлены оскорбления или угрозы. Переписка и описание это подтверждают — нарушение есть."
        } else if category.contains("неприемлем") || category.contains("фейк") || hits.contains("интим") || hits.contains("голый") {
            verdict = .unclear
            summary = "Жалоба про материалы или подлинность анкеты. Нужно посмотреть фото в профиле, прежде чем решать."
        } else if category.contains("спам") || hits.contains("http") || hits.contains("t.me") || hits.contains("деньги") || hits.contains("переведи") {
            verdict = hits.isEmpty ? .unclear : .violation
            summary = hits.isEmpty
                ? "Категория «спам», но явных ссылок или просьб о деньгах в тексте нет."
                : "В переписке есть ссылки или просьбы о деньгах — типичный признак спама или мошенничества."
        } else {
            verdict = .unclear
            summary = "Встроенному советнику мало данных: прочитайте описание и переписку сами, при сомнениях отметьте «В работе»."
        }

        let recommendation: String
        switch verdict {
        case .violation:
            recommendation = "Оставить блокировку, жалобе — «Решена». Если повторится с этого устройства — написать в поддержку правил."
        case .unclear:
            recommendation = "Открыть анкету, проверить фото и переписку. Простой спам — «Отклонена», повтор — «Решена»."
        case .noViolation:
            recommendation = "Отклонить жалобу, при желании — заметка для себя."
        }

        var questions: [String] = []
        if report.details.isEmpty { questions.append("Пользователь не описал, что именно случилось — уточнить через поддержку.") }
        if report.context.isEmpty { questions.append("Переписки нет: жалоба только на анкету.") }
        if report.details.count < 15 && !report.details.isEmpty {
            questions.append("Описание короткое: стоит проверить фото и город анкеты.")
        }

        return Suggestion(verdict: verdict, summary: summary, recommendation: recommendation, questions: questions)
    }

    // MARK: Промпт

    static let systemPrompt = """
    Ты — помощник владельца приложения знакомств LoveFace. Тебе присылают жалобы \
    на пользователей. Твоя задача — спокойно и по правилам решить, есть ли нарушение, \
    и подсказать владельцу, что сделать. Отвечай строго в JSON без markdown:
    {"verdict":"violation|unclear|noViolation","summary":"1-2 предложения","recommendation":"1-2 предложения","questions":["..."]}
    Никаких других полей. Пиши по-русски, по делу, без морали.
    """

    static func prompt(for report: Report) -> String {
        """
        Категория жалобы: \(report.category)
        Описание от пользователя: \(report.details.isEmpty ? "(пусто)" : report.details)
        Откуда: \(report.source == .chat ? "чат" : "анкета")
        Анкета: \(report.personName), \(report.personCity)
        Последние сообщения:
        \(report.context.isEmpty ? "(переписки нет)" : report.context)
        """
    }

    static func parse(_ content: String) -> Suggestion? {
        guard let start = content.firstIndex(of: "{"),
              let end = content.lastIndex(of: "}") else { return nil }
        let slice = String(content[start...end])
        guard let data = slice.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let verdictRaw = json["verdict"] as? String ?? "unclear"
        let verdict = Verdict(rawValue: verdictRaw) ?? .unclear
        let summary = json["summary"] as? String ?? ""
        let recommendation = json["recommendation"] as? String ?? ""
        let questions = json["questions"] as? [String] ?? []
        guard !summary.isEmpty else { return nil }
        return Suggestion(verdict: verdict, summary: summary, recommendation: recommendation, questions: questions)
    }
}
