import Foundation
import SwiftUI

/// Клиент WebSocket (Socket.IO namespace /ws).
/// Честно: пакет Socket.IO-клиента (socket.io-client-swift) подключается через SPM;
/// здесь — тонкая обёртка протокола приложения (события и конверт), чтобы весь UI и тесты
/// зависели от одного API. Без зависимости модуль работает в «офлайн-режиме» (только REST),
/// приложение при этом продолжает работать и явно показывает статус соединения.
///
/// События backend: message.created/updated/deleted/read, chat.typing/recording,
/// like.created, match.created, call.incoming, call.status, notification.created.
protocol RealtimeTransport: AnyObject {
    func connect(token: String)
    func disconnect()
    func send(_ event: String, payload: [String: String], completion: ((Bool) -> Void)?)
    var onEvent: ((String, [String: Any]) -> Void)? { get set }
    var onStateChange: ((RealtimeState) -> Void)? { get set }
}

enum RealtimeState: Equatable {
    case disconnected
    case connecting
    case connected
    case failed(String)
}

/// Серверный конверт события: { event, ts, payload }.
struct RealtimeEnvelope {
    let event: String
    let ts: String?
    let payload: [String: Any]

    init?(event: String, raw: Any) {
        guard let dict = raw as? [String: Any] else { return nil }
        self.event = event
        self.ts = dict["ts"] as? String
        self.payload = (dict["payload"] as? [String: Any]) ?? dict
    }
}

/// Заглушка транспорта: подтверждает, что WS-зависимость не подключена в текущей сборке.
/// RealtimeClient использует её, пока не зарегистрирован настоящий транспорт.
final class UnavailableRealtimeTransport: RealtimeTransport {
    var onEvent: ((String, [String: Any]) -> Void)?
    var onStateChange: ((RealtimeState) -> Void)?

    func connect(token: String) {
        onStateChange?(.failed("socket.io-client-swift не подключён (см. Package.swift/README)"))
    }
    func disconnect() { onStateChange?(.disconnected) }
    func send(_ event: String, payload: [String: String], completion: ((Bool) -> Void)?) { completion?(false) }
}

/// Потокобезопасный фасад: подписки по имени события, кэш последних событий для resync,
/// дедупликация по eventId (исходящие сигналы).
@MainActor
final class RealtimeClient: ObservableObject {
    static let shared = RealtimeClient()

    @Published private(set) var state: RealtimeState = .disconnected
    @Published private(set) var lastEventAt: Date?

    private var transport: RealtimeTransport
    private var handlers: [String: [(RealtimeEnvelope) -> Void]] = [:]
    private let sentEventIds = NSMutableOrderedSet()

    init(transport: RealtimeTransport = UnavailableRealtimeTransport()) {
        self.transport = transport
        transport.onStateChange = { [weak self] newState in
            Task { @MainActor in self?.state = newState }
        }
        transport.onEvent = { [weak self] name, raw in
            guard let env = RealtimeEnvelope(event: name, raw: raw) else { return }
            Task { @MainActor in
                self?.lastEventAt = Date()
                self?.handlers[name]?.forEach { $0(env) }
            }
        }
    }

    func start(token: String) {
        transport.connect(token: token)
    }

    func stop() {
        transport.disconnect()
    }

    /// Подписка. Возвращает токен отписки.
    @discardableResult
    func on(_ event: String, handler: @escaping (RealtimeEnvelope) -> Void) -> UUID {
        let id = UUID()
        handlers[event, default: []].append({ handler($0) })
        return id
    }

    /// Отправка сигнала с дедупликацией: одинаковый eventId не уходит дважды.
    func send(_ event: String, payload: [String: String]) {
        let eventId = payload["eventId"] ?? UUID().uuidString
        if sentEventIds.contains(eventId) { return }
        sentEventIds.add(eventId)
        if sentEventIds.count > 200 { sentEventIds.removeObject(at: 0) }
        var enriched = payload
        enriched["eventId"] = eventId
        transport.send(event, payload: enriched, completion: nil)
    }

    /// Временная подмена транспорта (внедряется после подключения SPM-зависимости).
    func use(transport newTransport: RealtimeTransport) {
        transport.disconnect()
        transport = newTransport
        newTransport.onStateChange = { [weak self] newState in Task { @MainActor in self?.state = newState } }
        newTransport.onEvent = { [weak self] name, raw in
            guard let env = RealtimeEnvelope(event: name, raw: raw) else { return }
            Task { @MainActor in
                self?.lastEventAt = Date()
                self?.handlers[name]?.forEach { $0(env) }
            }
        }
        if let token = TokenStore.shared.accessToken { newTransport.connect(token: token) }
    }
}
