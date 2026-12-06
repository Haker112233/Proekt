import Foundation

// MARK: - Пользователь

/// Пол пользователя и «кого ищу».
enum Gender: String, Codable, CaseIterable, Identifiable {
    case male, female, other
    var id: String { rawValue }

    var title: String {
        switch self {
        case .male: return "Мужчина"
        case .female: return "Женщина"
        case .other: return "Другое"
        }
    }
}

/// Кого показывать в ленте.
enum GenderPreference: String, Codable, CaseIterable, Identifiable {
    case male, female, any
    var id: String { rawValue }

    var title: String {
        switch self {
        case .male: return "Мужчин"
        case .female: return "Женщин"
        case .any: return "Всех"
        }
    }

    func matches(_ gender: Gender) -> Bool {
        switch self {
        case .male: return gender == .male
        case .female: return gender == .female
        case .any: return true
        }
    }
}

enum RelationshipGoal: String, Codable, CaseIterable, Identifiable {
    case serious, dating, friendship, chat
    var id: String { rawValue }
    var title: String {
        switch self {
        case .serious: return "Серьёзные отношения"
        case .dating: return "Свидания"
        case .friendship: return "Дружба"
        case .chat: return "Общение"
        }
    }
}

/// Интересы — фиксированный каталог (как в приложениях знакомств).
enum Interest: String, Codable, CaseIterable, Identifiable {
    case cinema, music, books, sport, travel, cooking, art, tech, games, nature, animals, photo, dancing, yoga, cars, languages
    var id: String { rawValue }

    var title: String {
        switch self {
        case .cinema: return "Кино и сериалы"
        case .music: return "Музыка"
        case .books: return "Книги"
        case .sport: return "Спорт"
        case .travel: return "Путешествия"
        case .cooking: return "Кулинария"
        case .art: return "Искусство"
        case .tech: return "Технологии"
        case .games: return "Игры"
        case .nature: return "Природа"
        case .animals: return "Животные"
        case .photo: return "Фото"
        case .dancing: return "Танцы"
        case .yoga: return "Йога"
        case .cars: return "Авто"
        case .languages: return "Языки"
        }
    }

    var symbol: String { "sparkles" }
}

/// Мой профиль. Хранится локально, целиком под контролем пользователя.
struct UserProfile: Codable, Identifiable, Equatable {
    var id: String
    var phone: String
    var displayName: String
    var birthDate: Date
    var gender: Gender
    var seek: GenderPreference
    var city: String
    var bio: String
    var job: String
    var education: String
    var height: Int?
    var goals: [RelationshipGoal]
    var interests: [Interest]
    /// Идентификаторы фото во внутреннем хранилище (первый — главный).
    var photoIDs: [String]
    var isHidden: Bool
    /// Радиус поиска в километрах (1…10000).
    var searchRadiusKm: Int
    /// Искать только в своём городе (игнорирует радиус).
    var searchOnlyMyCity: Bool
    /// Публичная страница (только у владельца приложения): посты, подписчики.
    var hasPublicPage: Bool
    /// Ник для ссылки на анкету: loveface.app/@ник
    var username: String = ""
    var createdAt: Date

    var age: Int {
        Calendar.current.dateComponents([.year], from: birthDate, to: Date()).year ?? 18
    }

    var isCompleteForFeed: Bool {
        !displayName.isEmpty && !city.isEmpty && !photoIDs.isEmpty && !bio.isEmpty
    }

    static func empty(phone: String) -> UserProfile {
        UserProfile(
            id: UUID().uuidString,
            phone: phone,
            displayName: "",
            birthDate: Calendar.current.date(byAdding: .year, value: -25, to: Date()) ?? Date(),
            gender: .male,
            seek: .any,
            city: "",
            bio: "",
            job: "",
            education: "",
            height: nil,
            goals: [],
            interests: [],
            photoIDs: [],
            isHidden: false,
            searchRadiusKm: 50,
            searchOnlyMyCity: false,
            hasPublicPage: false,
            createdAt: Date()
        )
    }
}

// MARK: - Анкета в ленте / лайки / мэтчи

/// Чужой профиль — то, что видно другим. Приватность: ни телефона, ни точного места.
struct Person: Codable, Identifiable, Equatable {
    var id: String
    var displayName: String
    var age: Int
    var gender: Gender
    var city: String
    var distanceKm: Int?
    var bio: String
    var job: String
    var education: String
    var height: Int?
    var goals: [RelationshipGoal]
    var interests: [Interest]
    var photoIDs: [String]
    var isVerified: Bool
    var lastActive: Date

    var mainPhotoID: String? { photoIDs.first }
    var isOnline: Bool { Date().timeIntervalSince(lastActive) < 300 }
}

enum LikeDecision: String, Codable {
    case like, skip, superLike
}

/// Входящий лайк.
struct IncomingLike: Codable, Identifiable, Equatable {
    var id: String
    var person: Person
    var createdAt: Date
    var isSuperLike: Bool
}

/// Взаимная симпатия (мэтч).
struct Match: Codable, Identifiable, Equatable {
    var id: String
    var person: Person
    var createdAt: Date
    var hasChat: Bool
    var chatID: String
}

// MARK: - Переписка

/// Тип сообщения: текст, голосовое, видеокружок, фото или видео-файл.
enum MessageKind: String, Codable {
    case text, voice, video, photo
}

struct ChatMessage: Codable, Identifiable, Equatable {
    var id: String
    var chatID: String
    var senderID: String
    var text: String
    var createdAt: Date
    var isRead: Bool
    var kind: MessageKind = .text
    /// Имя файла во внутреннем хранилище медиа (для voice/video).
    var mediaID: String?
    /// Длительность голосового/кружка, секунды.
    var duration: Double?
}

struct Chat: Codable, Identifiable, Equatable {
    var id: String
    var person: Person
    var messages: [ChatMessage]
    var unreadCount: Int
    var isMuted: Bool
    var isPinned: Bool = false
    /// Чат «ожидает ответа»: человеку написали первым, он ещё не ответил.
    /// Писать повторно нельзя — одна попытка, как в приложениях знакомств.
    var isAwaitingReply: Bool = false
    var createdAt: Date

    var lastMessage: ChatMessage? { messages.last }
    var lastActivity: Date { messages.last?.createdAt ?? createdAt }
}

// MARK: - Справочники

enum Cities {
    /// Крупные города России и СНГ — выбор + ручной ввод.
    static let russia: [String] = [
        "Москва", "Санкт-Петербург", "Новосибирск", "Екатеринбург", "Казань",
        "Нижний Новгород", "Челябинск", "Самара", "Омск", "Ростов-на-Дону",
        "Уфа", "Красноярск", "Воронеж", "Пермь", "Волгоград", "Краснодар",
        "Саратов", "Тюмень", "Тольятти", "Ижевск", "Барнаул", "Ульяновск",
        "Иркутск", "Хабаровск", "Ярославль", "Владивосток", "Махачкала",
        "Томск", "Оренбург", "Кемерово", "Новокузнецк", "Рязань", "Астрахань",
        "Пенза", "Липецк", "Киров", "Чебоксары", "Тула", "Калининград", "Брянск",
        "Курск", "Иваново", "Магнитогорск", "Тверь", "Ставрополь", "Белгород",
        "Сочи", "Архангельск", "Владимир", "Смоленск", "Курган", "Орёл",
        "Череповец", "Вологда", "Мурманск", "Якутск", "Тамбов", "Грозный",
        "Стерлитамак", "Кострома", "Петрозаводск", "Нижний Тагил", "Йошкар-Ола",
        "Новороссийск", "Химки", "Подольск", "Королёв", "Мытищи", "Люберцы",
        "Красногорск", "Балашиха", "Одинцово", "Домодедово"
    ]

    static let cis: [String] = [
        "Минск", "Гомель", "Брест", "Витебск", "Гродно", "Могилёв",
        "Алматы", "Астана", "Шымкент", "Караганда", "Актобе",
        "Ташкент", "Самарканд", "Бухара",
        "Бишкек", "Ош", "Душанбе", "Ереван", "Баку", "Тбилиси", "Кишинёв"
    ]

    static var all: [String] { russia + cis }
}

// MARK: - Публичная страница владельца

/// Пост на странице: текст, фото, дата, счётчики.
struct OwnerPost: Codable, Identifiable, Equatable {
    var id: String
    var text: String
    var photoIDs: [String]
    var createdAt: Date
    var likes: Int
    var isPinned: Bool = false
    var comments: [OwnerComment]
}

/// Подписчик страницы.
struct OwnerSubscriber: Codable, Identifiable, Equatable {
    var id: String
    var displayName: String
    var city: String
    var subscribedAt: Date
}

/// Комментарий под постом.
struct OwnerComment: Codable, Identifiable, Equatable {
    var id: String
    var author: String
    var text: String
    var createdAt: Date
}

// MARK: - Жалобы

/// Жалоба от пользователя: приходит владельцу в админку.
struct Report: Codable, Identifiable, Equatable {
    enum Status: String, Codable, CaseIterable, Identifiable {
        case new        // новая, никто не смотрел
        case inReview   // разбираю
        case resolved   // решено
        case rejected   // отклонена

        var id: String { rawValue }
        var title: String {
            switch self {
            case .new: return "Новая"
            case .inReview: return "В работе"
            case .resolved: return "Решена"
            case .rejected: return "Отклонена"
            }
        }
    }

    enum Source: String, Codable {
        case profile, chat
    }

    var id: String
    var personID: String
    var personName: String
    var personCity: String
    var personPhotoID: String?
    var source: Source
    /// Категория: спам, фейк, другое…
    var category: String
    /// Что именно произошло — обязательно, если категория «Другое»,
    /// и очень желательно во всех остальных случаях.
    var details: String
    /// Последние сообщения из чата — контекст для разбора.
    var context: String
    var createdAt: Date
    var status: Status
    /// Пометка владельца при разборе.
    var adminNote: String
}
