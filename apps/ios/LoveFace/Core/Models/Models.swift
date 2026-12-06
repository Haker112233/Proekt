import Foundation

// MARK: - Auth

struct AuthUser: Codable, Identifiable {
    let id: String
    let status: String
    let email: String?
    let phoneVerified: Bool
    let birthDate: String?
}

struct AuthMe: Decodable {
    let userId: String?
}


struct RegisterResult: Decodable {
    struct User: Decodable {
        let id: String
        let status: String
    }
    let user: User
    let tokens: TokenPair
    let nextStep: String?
}

struct LoginResult: Decodable {
    let user: User
    let tokens: TokenPair
    struct User: Decodable {
        let id: String
        let status: String
        let email: String?
        let phoneVerified: Bool
    }
}

struct PhoneCodeResult: Decodable {
    let phoneE164: String
    let expiresInSec: Int
    let devCode: String?
}

// MARK: - Профиль

struct MyProfile: Decodable {
    let profile: ProfileDetail
    let interestCodes: [String]?
    let goals: [String]?
}

struct ProfileDetail: Decodable, Identifiable {
    let id: String
    let displayName: String
    let gender: String?
    let cityName: String?
    let bio: String?
    let completeness: Int?
    let isPaused: Bool?
    let isVerified: Bool?
    let mainPhotoId: String?
    let photos: [PhotoRef]?
    let interests: [String]?
    let goals: [String]?
}

struct PhotoRef: Decodable, Identifiable {
    let id: String
    let sortOrder: Int?
    let moderationStatus: String?
    let isMain: Bool?
}

/// Пустой ответ API ({success:true} без data). Internal, т.к. используется в APIClient и экранах.
struct _NoData: Decodable { init() {} }
struct OkResult: Decodable { let ok: Bool? }

// MARK: - Лента

struct FeedPage: Decodable {
    let items: [FeedCard]
    let nextCursor: String?
    let radiusKm: Int?
    let radiusExpanded: Bool?
    let notice: String?
    let skippedCount: Int?
}

struct FeedCard: Decodable, Identifiable {
    var id: String { profileId }
    let profileId: String
    let displayName: String
    let age: Int?
    let gender: String?
    let cityName: String?
    let bio: String?
    let heightCm: Int?
    let education: String?
    let work: String?
    let maritalStatus: String?
    let zodiac: String?
    let isVerified: Bool?
    let distanceKm: Int?
    let isOnline: Bool?
    let mainPhotoId: String?
    let photoIds: [String]?
    let interests: [String]?
    let goals: [String]?
}

// MARK: - Лайки

struct LikeResult: Decodable {
    let likeId: String
    let status: String
    let matched: Bool?
    let matchId: String?
    let chatId: String?
}

struct LikeItem: Decodable, Identifiable {
    let likeId: String
    var id: String { likeId }
    let profileId: String?
    let displayName: String?
    let age: Int?
    let mainPhotoId: String?
    let isVerified: Bool?
    let createdAt: String?
}

struct LikeCounters: Decodable {
    let incoming: Int
    let outgoing: Int
    let mutual: Int
    let unreadIncoming: Int?
}

// MARK: - Чаты и сообщения

struct ChatListItem: Decodable, Identifiable {
    var id: String { chatId }
    let chatId: String
    let kind: String
    let peer: Peer
    let lastMessage: LastMessage?
    let unreadCount: Int
    let isPinned: Bool
    let isMuted: Bool
    let lastMessageAt: String?

    struct Peer: Decodable {
        let profileId: String
        let displayName: String
        let mainPhotoId: String?
        let isVerified: Bool
        let isOnline: Bool
        let lastActiveAt: String?
    }

    struct LastMessage: Decodable {
        let id: String
        let senderProfileId: String
        let type: String
        let preview: String
        let createdAt: String
        let deleted: Bool
    }
}

struct MessageItem: Decodable, Identifiable {
    let id: String
    let chatId: String?
    let senderProfileId: String
    let type: String
    let text: String?
    let createdAt: String
    let editedAt: String?
    let clientMessageId: String?
    let attachments: [Attachment]?

    var isSystem: Bool { type == "SYSTEM" }

    struct Attachment: Decodable, Identifiable {
        let id: String
        let kind: String
        let durationSec: Int?
        let viewOnce: Bool?
        let opened: Bool?
    }
}

struct MessagePage: Decodable {
    let items: [MessageItem]
    let nextCursor: String?
}

struct SendMessageResult: Decodable {
    let message: MessageItem
    let duplicate: Bool?
}

struct CallConsents: Decodable {
    let myStatus: String
    let peerStatus: String
    let canCall: Bool
    let livekitConfigured: Bool
}

struct StartCallResult: Decodable, Identifiable {
    var id: String { callId }
    let callId: String
    let status: String
    let roomName: String?
    let token: String?
    let serverUrl: String?
}

struct NotificationItem: Decodable, Identifiable {
    let id: String
    let type: String
    let payload: [String: String]?
    let isRead: Bool
    let createdAt: String
}

struct NotificationPage: Decodable {
    let items: [NotificationItem]
    let nextCursor: String?
}

struct UnreadCounts: Decodable {
    let total: Int
    let byType: [String: Int]?
}

// MARK: - DTO запросов

struct RegisterDTO: Encodable {
    let email: String
    let password: String
    let phone: String
    let phoneCode: String
    let birthDate: String
}

struct PhoneRequestDTO: Encodable {
    let phone: String
    let purpose: String
}

struct LoginDTO: Encodable {
    let email: String
    let password: String
}

struct ProfileUpdateDTO: Encodable {
    let displayName: String?
    let gender: String?
    let cityName: String?
    let bio: String?
}

struct PublishDTO: Encodable {
    let termsAccepted = true
    let privacyPolicyAccepted = true
    let pdConsentAccepted = true
}

struct LikeDTO: Encodable {
    let targetProfileId: String
}

struct SendMessageDTO: Encodable {
    let type: String
    let text: String
    let clientMessageId: String
}

struct ConsentDTO: Encodable {
    let granted: Bool
}

struct StartCallDTO: Encodable {
    let type: String
}
