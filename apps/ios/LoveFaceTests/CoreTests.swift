import XCTest
@testable import LoveFace

/// Unit-тесты ядра клиента: декодирование конверта, ошибок, realtime и дедупликация.
/// Сеть не используется — только чистые преобразования.
final class EnvelopeTests: XCTestCase {

    func testFeedCardDecoding() throws {
        let json = """
        {"success":true,"requestId":"r1","data":{"profileId":"p1","displayName":"Анна","age":28,
         "gender":"FEMALE","cityName":"Москва","bio":null,"distanceKm":3,"isOnline":true,
         "mainPhotoId":"ph1","photoIds":["ph1"],"interests":["sport"],"goals":["serious"]}}
        """.data(using: .utf8)!
        let envelope = try JSONDecoder().decode(APIEnvelope<FeedCard>.self, from: json)
        XCTAssertTrue(envelope.success)
        XCTAssertEqual(envelope.data?.profileId, "p1")
        XCTAssertEqual(envelope.data?.displayName, "Анна")
        XCTAssertEqual(envelope.data?.distanceKm, 3)
        XCTAssertEqual(envelope.data?.isOnline, true)
    }

    func testErrorEnvelope() throws {
        let json = """
        {"success":false,"requestId":"r2","error":{"code":"FORBIDDEN","message":"Нет доступа"}}
        """.data(using: .utf8)!
        let envelope = try JSONDecoder().decode(APIEnvelope<FeedCard>.self, from: json)
        XCTAssertFalse(envelope.success)
        XCTAssertEqual(envelope.error?.code, "FORBIDDEN")
        XCTAssertNil(envelope.data)
    }

    func testRealtimeEnvelopeUnwrapsPayload() {
        let raw: [String: Any] = ["event": "message.created", "ts": "2026-12-06T10:00:00Z", "payload": ["chatId": "c1", "messageId": "m1"]]
        let env = RealtimeEnvelope(event: "message.created", raw: raw)
        XCTAssertNotNil(env)
        XCTAssertEqual(env?.payload["chatId"] as? String, "c1")
        XCTAssertEqual(env?.payload["messageId"] as? String, "m1")
    }

    @MainActor
    func testRealtimeSendDeduplicatesByEventId() async {
        let stub = RecordingTransport()
        let client = RealtimeClient(transport: stub)
        client.send("chat.typing", payload: ["chatId": "c1", "eventId": "evt-1"])
        client.send("chat.typing", payload: ["chatId": "c1", "eventId": "evt-1"])
        XCTAssertEqual(stub.sent.count, 1)
        XCTAssertEqual(stub.sent.first?.1["chatId"], "c1")
    }
}

// Вспомогательная реализация, не зависящая от реального Socket.IO.
final class RecordingTransport: RealtimeTransport {
    var onEvent: ((String, [String: Any]) -> Void)?
    var onStateChange: ((RealtimeState) -> Void)?
    var sent: [(String, [String: String])] = []
    func connect(token: String) { onStateChange?(.connected) }
    func disconnect() { onStateChange?(.disconnected) }
    func send(_ event: String, payload: [String: String], completion: ((Bool) -> Void)?) {
        sent.append((event, payload))
        completion?(true)
    }
}
