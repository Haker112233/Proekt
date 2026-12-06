import Foundation

// MARK: - Конверт ответа API
//
// Все ответы backend: { "success": true, "requestId": "...", "data": ... }
// Ошибки: { "success": false, "error": { "code": "...", "message": "..." } }

struct APIEnvelope<T: Decodable>: Decodable {
    let success: Bool
    let requestId: String?
    let data: T?
    let error: APIErrorBody?
}

struct APIErrorBody: Decodable {
    let code: String
    let message: String

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // На боевом API бывает объект ошибки без code — не падаем, подставляем заглушку.
        code = (try? c.decode(String.self, forKey: .code)) ?? "UNKNOWN_ERROR"
        message = (try? c.decode(String.self, forKey: .message)) ?? "Неизвестная ошибка"
    }

    private enum CodingKeys: String, CodingKey { case code, message }

    init(code: String, message: String) {
        self.code = code
        self.message = message
    }
}

enum APIError: LocalizedError {
    case transport(Error)
    case server(code: String, message: String, status: Int)
    case unauthorized
    case decoding(Error)
    case notConfigured(String)

    var errorDescription: String? {
        switch self {
        case .transport(let e): return "Нет соединения с сервером: \(e.localizedDescription)"
        case .server(_, let message, _): return message
        case .unauthorized: return "Сессия истекла. Войдите заново."
        case .decoding: return "Некорректный ответ сервера"
        case .notConfigured(let what): return "Не настроено: \(what)"
        }
    }

    var code: String? {
        if case .server(let code, _, _) = self { return code }
        if case .notConfigured = self { return "PROVIDER_NOT_CONFIGURED" }
        return nil
    }
}

// MARK: - Клиент REST API

/// Единый клиент. Базовый URL конфигурируется (Info.plist: API_BASE_URL).
/// Пробрасывает access-токен, при 401 пытается обновить сессию через refresh-токен ОДИН раз.
final class APIClient {
    static let shared = APIClient()

    var baseURL: URL
    private let session: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder
    private let tokenStore: TokenStore

    private let refreshLock = NSLock()
    private var refreshTask: Task<Void, Error>?

    init(baseURL: URL = ServerConfig.current, session: URLSession = .shared, tokenStore: TokenStore = .shared) {
        self.baseURL = baseURL
        self.session = session
        self.tokenStore = tokenStore
        self.decoder = JSONDecoder()
        self.decoder.keyDecodingStrategy = .useDefaultKeys
        self.encoder = JSONEncoder()
    }

    /// Действующий адрес сервера (пользователь может поменять его на экране входа,
    /// см. ServerConfig) — чтобы сборка без Xcode работала с любым туннелем.
    static var defaultBaseURL: URL { ServerConfig.current }

    // MARK: Публичный интерфейс

    func get<T: Decodable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        try await request(method: "GET", path: path, query: query, body: nil, authorized: true)
    }

    func post<T: Decodable, B: Encodable>(_ path: String, body: B?) async throws -> T {
        let data = body.flatMap { try? encoder.encode($0) }
        return try await request(method: "POST", path: path, query: [:], body: data, authorized: true)
    }

    func post<T: Decodable>(_ path: String) async throws -> T {
        try await request(method: "POST", path: path, query: [:], body: nil, authorized: true)
    }

    func patch<T: Decodable, B: Encodable>(_ path: String, body: B?) async throws -> T {
        let data = body.flatMap { try? encoder.encode($0) }
        return try await request(method: "PATCH", path: path, query: [:], body: data, authorized: true)
    }

    func delete<T: Decodable>(_ path: String) async throws -> T {
        try await request(method: "DELETE", path: path, query: [:], body: nil, authorized: true)
    }

    /// Публичный GET без токена (health-check сервера на экране входа).
    func getPublic<T: Decodable>(_ path: String) async throws -> T {
        try await request(method: "GET", path: path, query: [:], body: nil, authorized: false)
    }

    /// Публичные (без токена) вызовы: login, регистрация, каталоги.
    func postPublic<T: Decodable, B: Encodable>(_ path: String, body: B?) async throws -> T {
        let data = body.flatMap { try? encoder.encode($0) }
        return try await request(method: "POST", path: path, query: [:], body: data, authorized: false)
    }

    // MARK: Реализация

    private func request<T: Decodable>(method: String, path: String, query: [String: String], body: Data?, authorized: Bool) async throws -> T {
        let url = try buildURL(path: path, query: query)
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 30
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body { req.httpBody = body }
        if authorized, let token = tokenStore.accessToken {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let (data, response) = try await perform(req)
        guard let http = response as? HTTPURLResponse else { throw APIError.decoding(URLError(.badServerResponse)) }

        if http.statusCode == 401 {
            // Одна попытка обновления сессии на конкурентные запросы.
            if authorized, tokenStore.refreshToken != nil {
                try await refreshIfNeeded()
                return try await request(method: method, path: path, query: query, body: body, authorized: authorized)
            }
            tokenStore.clear()
            throw APIError.unauthorized
        }

        let envelope: APIEnvelope<T>
        do {
            envelope = try decoder.decode(APIEnvelope<T>.self, from: data)
        } catch {
            throw APIError.decoding(error)
        }

        guard http.statusCode < 400, envelope.success else {
            let err = envelope.error ?? APIErrorBody(code: "HTTP_\(http.statusCode)", message: "Ошибка сервера")
            throw APIError.server(code: err.code, message: err.message, status: http.statusCode)
        }
        if let value = envelope.data { return value }
        // Ответ без data (например {success:true}) допустим только для «пустых» типов.
        if let empty = _NoData() as? T { return empty }
        throw APIError.decoding(URLError(.zeroByteResource))
    }

    private func perform(_ req: URLRequest) async throws -> (Data, URLResponse) {
        do {
            return try await session.data(for: req)
        } catch {
            throw APIError.transport(error)
        }
    }

    private func refreshIfNeeded() async throws {
        refreshLock.lock()
        defer { refreshLock.unlock() }
        if let existing = refreshTask {
            try await existing.value
            return
        }
        let task = Task<Void, Error> {
            guard let refresh = tokenStore.refreshToken else { throw APIError.unauthorized }
            var req = URLRequest(url: try buildURL(path: "/auth/refresh", query: [:]))
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try encoder.encode(["refreshToken": refresh])
            let (data, response) = try await session.data(for: req)
            guard let http = response as? HTTPURLResponse, http.statusCode < 400 else {
                tokenStore.clear()
                throw APIError.unauthorized
            }
            // Ответ /auth/refresh: { tokens: { accessToken, refreshToken, ... }, user: {...} }
            let envelope = try decoder.decode(APIEnvelope<RefreshResult>.self, from: data)
            guard let pair = envelope.data?.tokens else {
                tokenStore.clear()
                throw APIError.unauthorized
            }
            tokenStore.save(access: pair.accessToken, refresh: pair.refreshToken)
        }
        refreshTask = task
        defer { refreshTask = nil }
        try await task.value
    }

    private func buildURL(path: String, query: [String: String]) throws -> URL {
        var comps = URLComponents(url: baseURL.appendingPathComponent("api/v1" + path), resolvingAgainstBaseURL: false)
        comps?.path = comps?.path.replacingOccurrences(of: "//", with: "/")
        if !query.isEmpty {
            comps?.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        guard let url = comps?.url else { throw APIError.decoding(URLError(.badURL)) }
        return url
    }
}

struct TokenPair: Decodable {
    let accessToken: String
    let refreshToken: String
}

/// /auth/refresh возвращает пару токенов вместе с публичным пользователем.
struct RefreshResult: Decodable {
    let tokens: TokenPair
}
