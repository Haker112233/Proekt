import Foundation
import Observation

/// Локальная база приложения (JSON-файлы в Application Support).
///
/// Приложение полностью работает без сервера: аккаунт, анкеты, лайки,
/// мэтчи и переписка живут на устройстве. Когда появится backend, сюда
/// добавляется синхронизация — интерфейс экранов при этом не меняется.
@Observable
final class LocalStore {
    static let shared = LocalStore()

    private let root: URL
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    private(set) var profile: UserProfile?
    /// Люди, которых видно в ленте (демо-наполнение для показа интерфейса —
    /// убирается в админке одним переключателем).
    private(set) var catalog: [Person] = []
    /// Кого я лайкнул / пропустил: id → решение.
    private(set) var decisions: [String: LikeDecision] = [:]
    /// Входящие лайки мне.
    private(set) var incoming: [IncomingLike] = []
    /// Мэтчи.
    private(set) var matches: [Match] = []
    /// Чаты: id → Chat.
    private(set) var chats: [Chat] = []

    private init() {
        root = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("LoveFace", isDirectory: true)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)

        encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601

        load()
    }

    // MARK: Файлы

    private func url(_ name: String) -> URL { root.appendingPathComponent("\(name).json") }

    private func read<T: Decodable>(_ name: String, as: T.Type) -> T? {
        guard let data = try? Data(contentsOf: url(name)) else { return nil }
        return try? decoder.decode(T.self, from: data)
    }

    /// Профиль, сохранённый до появления новых полей (радиус, «только мой город»),
    /// читаем с подстановкой значений по умолчанию, а не теряем.
    private func readProfile() -> UserProfile? {
        guard let data = try? Data(contentsOf: url("profile")) else { return nil }
        if let value = try? decoder.decode(UserProfile.self, from: data) { return value }
        // Старый формат: добираем недостающее.
        guard var json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        if json["searchRadiusKm"] == nil { json["searchRadiusKm"] = 50 }
        if json["searchOnlyMyCity"] == nil { json["searchOnlyMyCity"] = false }
        if json["hasPublicPage"] == nil { json["hasPublicPage"] = false }
        if json["username"] == nil { json["username"] = "" }
        guard let patched = try? JSONSerialization.data(withJSONObject: json) else { return nil }
        return try? decoder.decode(UserProfile.self, from: patched)
    }

    /// Чтение с запасными значениями: данные, сохранённые старой версией,
    /// получают новые поля по умолчанию и не теряются после обновления.
    private func readLenient<T: Decodable>(_ name: String, as: T.Type, defaults: [String: Any]) -> T? {
        guard let data = try? Data(contentsOf: url(name)) else { return nil }
        if let value = try? decoder.decode(T.self, from: data) { return value }
        guard var json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        for (key, value) in defaults where json[key] == nil { json[key] = value }
        guard let patched = try? JSONSerialization.data(withJSONObject: json) else { return nil }
        return try? decoder.decode(T.self, from: patched)
    }

    private func write<T: Encodable>(_ value: T, to name: String) {
        guard let data = try? encoder.encode(value) else { return }
        try? data.write(to: url(name), options: .atomic)
    }

    // MARK: Аккаунты на устройстве

    /// Все анкеты, созданные на этом телефоне: номер → анкета.
    /// Позволяют переключаться между аккаунтами и регистрировать новые.
    private(set) var profiles: [String: UserProfile] = [:]

    func loadProfiles() {
        profiles = read("profiles", as: [String: UserProfile].self) ?? [:]
        if let profile, profiles[PhoneValidator.normalize(profile.phone)] == nil {
            profiles[PhoneValidator.normalize(profile.phone)] = profile
        }
    }

    /// Аккаунт по номеру — чтобы войти в него снова без анкеты заново.
    func profile(for phone: String) -> UserProfile? {
        let key = PhoneValidator.normalize(phone)
        if let found = profiles[key] { return found }
        if let profile, PhoneValidator.normalize(profile.phone) == key { return profile }
        return nil
    }

    /// Список аккаунтов для экрана «Войти в другой».
    var accounts: [UserProfile] {
        var result = Array(profiles.values)
        if let profile, !result.contains(where: { $0.id == profile.id }) {
            result.append(profile)
        }
        return result.sorted { $0.createdAt > $1.createdAt }
    }

    func addProfile(_ value: UserProfile) {
        profiles[PhoneValidator.normalize(value.phone)] = value
        write(profiles, to: "profiles")
    }

    func load() {
        profile = readProfile()
        catalog = read("catalog", as: [Person].self) ?? []
        decisions = read("decisions", as: [String: LikeDecision].self) ?? [:]
        incoming = read("incoming", as: [IncomingLike].self) ?? []
        matches = read("matches", as: [Match].self) ?? []
        chats = read("chats", as: [Chat].self) ?? []
        loadOwnerPage()
        loadReports()
    }

    // MARK: Аккаунт

    /// Короткая ссылка на анкету: ник, иначе имя, иначе id.
    func profileLink(for profile: UserProfile?) -> String {
        guard let profile else { return "loveface.app" }
        let raw = profile.username.isEmpty ? profile.displayName : profile.username
        let slug = raw
            .lowercased()
            .replacingOccurrences(of: " ", with: "_")
            .filter { $0.isLetter || $0.isNumber || $0 == "_" }
        let tail = slug.isEmpty ? String(profile.id.prefix(8)) : slug
        return "loveface.app/@\(tail)"
    }

    /// Пароль админки — 0000 по умолчанию, пока владелец не поставил свой.
    func ensureAdminPassword() {
        AdminSettings.ensureDefaultPassword()
    }

    func saveProfile(_ value: UserProfile) {
        profile = value
        write(value, to: "profile")
        addProfile(value)
    }

    func deleteAccount() {
        profile = nil
        decisions = [:]
        incoming = []
        matches = []
        chats = []
        catalog = []
        ownerPosts = []
        subscribers = []
        likedPostIDs = []
        reports = []
        profiles = [:]
        for name in ["profile", "catalog", "decisions", "incoming", "matches", "chats", "profiles",
                     "owner.posts", "owner.subscribers", "owner.likes", "reports", "reports.v2"] {
            try? FileManager.default.removeItem(at: url(name))
        }
        PhotoStore.shared.deleteAll()
    }

    // MARK: Лента

    /// Анкеты к показу: не я, подходящий пол, в пределах радиуса, ещё не оценены.
    var feed: [Person] {
        guard let me = profile else { return [] }
        return catalog.filter { person in
            guard person.id != me.id, me.seek.matches(person.gender), decisions[person.id] == nil else {
                return false
            }
            if me.searchOnlyMyCity {
                return person.city.localizedCaseInsensitiveCompare(me.city) == .orderedSame
            }
            guard let distance = person.distanceKm else { return true }
            return distance <= me.searchRadiusKm
        }
    }

    // MARK: Публичная страница владельца

    /// Посты страницы владельца.
    private(set) var ownerPosts: [OwnerPost] = []
    /// Подписчики страницы.
    private(set) var subscribers: [OwnerSubscriber] = []
    /// Подписки: id постов, лайкнутых мной.
    private(set) var likedPostIDs: Set<String> = []

    func loadOwnerPage() {
        loadProfiles()
        ownerPosts = readLenient("owner.posts", as: [OwnerPost].self,
                                 defaults: ["isPinned": false, "comments": []]) ?? []
        subscribers = read("owner.subscribers", as: [OwnerSubscriber].self) ?? []
        likedPostIDs = Set(read("owner.likes", as: [String].self) ?? [])
    }

    func saveOwnerPosts() {
        ownerPosts.sort { lhs, rhs in
            if lhs.isPinned != rhs.isPinned { return lhs.isPinned }
            return lhs.createdAt > rhs.createdAt
        }
        write(ownerPosts, to: "owner.posts")
    }

    func addOwnerPost(_ post: OwnerPost) {
        ownerPosts.insert(post, at: 0)
        saveOwnerPosts()
    }

    func deleteOwnerPost(id: String) {
        ownerPosts.removeAll { $0.id == id }
        saveOwnerPosts()
    }

    func togglePostPin(id: String) {
        guard let index = ownerPosts.firstIndex(where: { $0.id == id }) else { return }
        ownerPosts[index].isPinned.toggle()
        saveOwnerPosts()
    }

    func togglePostLike(id: String) -> Bool {
        guard let index = ownerPosts.firstIndex(where: { $0.id == id }) else { return false }
        var liked = likedPostIDs
        if liked.contains(id) {
            liked.remove(id)
            ownerPosts[index].likes = max(0, ownerPosts[index].likes - 1)
        } else {
            liked.insert(id)
            ownerPosts[index].likes += 1
        }
        likedPostIDs = liked
        write(Array(liked), to: "owner.likes")
        saveOwnerPosts()
        return liked.contains(id)
    }

    func addComment(_ text: String, postID: String, author: String) {
        guard let index = ownerPosts.firstIndex(where: { $0.id == postID }) else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        ownerPosts[index].comments.append(OwnerComment(
            id: UUID().uuidString,
            author: author,
            text: trimmed,
            createdAt: Date()
        ))
        saveOwnerPosts()
    }

    func subscribe(name: String, city: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        guard !subscribers.contains(where: { $0.displayName == trimmed }) else { return }
        subscribers.append(OwnerSubscriber(
            id: UUID().uuidString,
            displayName: trimmed,
            city: city,
            subscribedAt: Date()
        ))
        write(subscribers, to: "owner.subscribers")
    }

    /// Сколько анкет отсекает текущий радиус — подсказка в фильтрах.
    var hiddenByRadiusCount: Int {
        guard let me = profile, !me.searchOnlyMyCity else { return 0 }
        return catalog.filter { person in
            person.id != me.id
                && me.seek.matches(person.gender)
                && decisions[person.id] == nil
                && (person.distanceKm ?? 0) > me.searchRadiusKm
        }.count
    }

    func decide(_ person: Person, _ decision: LikeDecision) {
        decisions[person.id] = decision
        write(decisions, to: "decisions")

        // Взаимность: с вероятностью из демо-профиля человек «отвечает» лайком.
        guard decision != .skip else { return }
        let asksBack = willMatch(person)
        if decision == .superLike || asksBack {
            createMatch(with: person)
            incoming.removeAll { $0.person.id == person.id }
            write(incoming, to: "incoming")
        }
    }

    /// Ответит ли человек взаимностью (для показа мэтч-экрана до записи решения).
    func willMatch(_ person: Person) -> Bool {
        if incoming.contains(where: { $0.person.id == person.id }) { return true }
        return SampleData.repliesBack.contains(person.id)
    }

    /// Убирает входящий лайк из списка (после ответа).
    func removeIncoming(_ like: IncomingLike) {
        incoming.removeAll { $0.id == like.id }
        write(incoming, to: "incoming")
    }

    func undoDecision(_ person: Person) {
        decisions.removeValue(forKey: person.id)
        write(decisions, to: "decisions")
    }

    private func createMatch(with person: Person) {
        guard !matches.contains(where: { $0.person.id == person.id }) else { return }
        let chat = Chat(id: UUID().uuidString, person: person, messages: [], unreadCount: 0, isMuted: false, createdAt: Date())
        matches.insert(Match(id: UUID().uuidString, person: person, createdAt: Date(), hasChat: true, chatID: chat.id), at: 0)
        chats.insert(chat, at: 0)
        write(matches, to: "matches")
        write(chats, to: "chats")
    }

    // MARK: Мэтчи и чаты

    func chat(id: String) -> Chat? { chats.first { $0.id == id } }

    func send(_ text: String, in chatID: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let index = chats.firstIndex(where: { $0.id == chatID }) else { return }
        let message = ChatMessage(
            id: UUID().uuidString,
            chatID: chatID,
            senderID: "me",
            text: trimmed,
            createdAt: Date(),
            isRead: true
        )
        chats[index].messages.append(message)
        write(chats, to: "chats")
        autoReply(in: index)
    }

    /// Первое сообщение человеку, с которым ещё нет мэтча.
    /// Даётся одна попытка: дальнейшие сообщения — только после ответа.
    @discardableResult
    func sendOutreach(_ text: String, to person: Person) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        // Уже писали — повторно нельзя.
        if chats.contains(where: { $0.person.id == person.id }) { return false }
        var chat = Chat(
            id: UUID().uuidString,
            person: person,
            messages: [],
            unreadCount: 0,
            isMuted: false,
            createdAt: Date()
        )
        chat.isAwaitingReply = true
        chat.messages.append(ChatMessage(
            id: UUID().uuidString,
            chatID: chat.id,
            senderID: "me",
            text: trimmed,
            createdAt: Date(),
            isRead: true
        ))
        chats.insert(chat, at: 0)
        write(chats, to: "chats")
        // Анкета «просмотрена»: не возвращается в ленту, пока человек не ответит.
        decisions[person.id] = .like
        write(decisions, to: "decisions")

        // Ответ собеседника. С сервером это придёт сокетом, сейчас — через паузу,
        // чтобы фишка «одно сообщение до ответа» работала и без сервера.
        let replies = SampleData.replies[person.id] ?? ["Привет! Рад(а), что написал(а) 🙂"]
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard let index = self.chats.firstIndex(where: { $0.id == chat.id }) else { return }
            self.chats[index].isAwaitingReply = false
            self.chats[index].messages.append(ChatMessage(
                id: UUID().uuidString,
                chatID: chat.id,
                senderID: person.id,
                text: replies.randomElement() ?? "",
                createdAt: Date(),
                isRead: false
            ))
            self.chats[index].unreadCount += 1
            self.write(self.chats, to: "chats")
        }
        return true
    }

    /// Ответил ли человек на первое сообщение: тогда чат открывается.
    func unlockIfReplied(personID: String) {
        guard let index = chats.firstIndex(where: { $0.person.id == personID }),
              chats[index].isAwaitingReply else { return }
        chats[index].isAwaitingReply = false
        write(chats, to: "chats")
    }

    /// Отправка голосового сообщения или видеокружка.
    func sendMedia(_ kind: MessageKind, mediaID: String, duration: Double, in chatID: String) {
        guard let index = chats.firstIndex(where: { $0.id == chatID }) else { return }
        let message = ChatMessage(
            id: UUID().uuidString,
            chatID: chatID,
            senderID: "me",
            text: "",
            createdAt: Date(),
            isRead: true,
            kind: kind,
            mediaID: mediaID,
            duration: duration
        )
        chats[index].messages.append(message)
        write(chats, to: "chats")
    }

    func togglePin(chatID: String) {
        guard let index = chats.firstIndex(where: { $0.id == chatID }) else { return }
        chats[index].isPinned.toggle()
        write(chats, to: "chats")
    }

    func markRead(chatID: String) {
        guard let index = chats.firstIndex(where: { $0.id == chatID }) else { return }
        chats[index].unreadCount = 0
        write(chats, to: "chats")
    }

    func toggleMute(chatID: String) {
        guard let index = chats.firstIndex(where: { $0.id == chatID }) else { return }
        chats[index].isMuted.toggle()
        write(chats, to: "chats")
    }

    func deleteChat(id: String) {
        chats.removeAll { $0.id == id }
        matches.removeAll { $0.chatID == id }
        write(chats, to: "chats")
        write(matches, to: "matches")
    }

    // MARK: Жалобы

    /// Все жалобы — только владельцу в админку.
    private(set) var reports: [Report] = []

    func loadReports() {
        reports = readLenient("reports.v2", as: [Report].self,
                              defaults: ["status": "new", "adminNote": "", "details": "",
                                         "context": "", "source": "profile"]) ?? []
    }

    private func saveReports() {
        reports.sort { $0.createdAt > $1.createdAt }
        write(reports, to: "reports.v2")
    }

    /// Отправить жалобу. Описание «Другое» обязательно — проверяем на входе.
    @discardableResult
    func submitReport(person: Person, category: String, details: String, source: Report.Source) -> Bool {
        let trimmed = details.trimmingCharacters(in: .whitespacesAndNewlines)
        if category == ReportReason.other.title, trimmed.isEmpty { return false }
        let chat = chats.first { $0.person.id == person.id }
        let context = (chat?.messages.suffix(8) ?? [])
            .map { message in
                let text = message.text.isEmpty ? "[вложение]" : message.text
                return "\(message.senderID == "me" ? "Я" : person.displayName): \(text)"
            }
            .joined(separator: "\n")
        let report = Report(
            id: UUID().uuidString,
            personID: person.id,
            personName: person.displayName,
            personCity: person.city,
            personPhotoID: person.photoIDs.first,
            source: source,
            category: category,
            details: trimmed,
            context: context,
            createdAt: Date(),
            status: .new,
            adminNote: ""
        )
        reports.insert(report, at: 0)
        saveReports()
        block(person: person)
        return true
    }

    func setReportStatus(_ status: Report.Status, id: String) {
        guard let index = reports.firstIndex(where: { $0.id == id }) else { return }
        reports[index].status = status
        saveReports()
    }

    func setReportNote(_ note: String, id: String) {
        guard let index = reports.firstIndex(where: { $0.id == id }) else { return }
        reports[index].adminNote = note
        saveReports()
    }

    func deleteReport(id: String) {
        reports.removeAll { $0.id == id }
        saveReports()
    }

    /// Сколько новых жалоб — бейдж в настройках и вкладке.
    var newReportCount: Int { reports.filter { $0.status == .new }.count }

    func report(person: Person, reason: String) {
        let entry = ["personId": person.id, "reason": reason, "date": ISO8601DateFormatter().string(from: Date())]
        var log = read("reports", as: [[String: String]].self) ?? []
        log.append(entry)
        write(log, to: "reports")
        block(person: person)
    }

    func block(person: Person) {
        catalog.removeAll { $0.id == person.id }
        chat(for: person).map { deleteChat(id: $0.id) }
        write(catalog, to: "catalog")
    }

    private func chat(for person: Person) -> Chat? {
        chats.first { $0.person.id == person.id }
    }

    /// Ответ собеседника — чтобы переписка в готовом приложении не была «в пустоту».
    private func autoReply(in index: Int) {
        let person = chats[index].person
        let lines = SampleData.replies[person.id] ?? []
        guard !lines.isEmpty else { return }
        let reply = lines.randomElement() ?? ""
        let chatID = chats[index].id
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            guard let idx = self.chats.firstIndex(where: { $0.id == chatID }) else { return }
            let message = ChatMessage(
                id: UUID().uuidString,
                chatID: chatID,
                senderID: person.id,
                text: reply,
                createdAt: Date(),
                isRead: false
            )
            self.chats[idx].messages.append(message)
            self.chats[idx].unreadCount += 1
            self.write(self.chats, to: "chats")
        }
    }

    // MARK: Наполнение каталога

    /// Демо-анкеты для показа интерфейса (в админке отключаются).
    func seedCatalogIfNeeded(includeSamples: Bool) {
        guard catalog.isEmpty, includeSamples else { return }
        catalog = SampleData.people
        incoming = SampleData.incomingLikes
        write(catalog, to: "catalog")
        write(incoming, to: "incoming")
    }

    /// Убрать текущую анкету (для переключения аккаунтов), остальные аккаунты
    /// на телефоне остаются.
    func clearCurrentProfile() {
        if let profile { profiles.removeValue(forKey: PhoneValidator.normalize(profile.phone)) }
        profile = nil
        try? FileManager.default.removeItem(at: url("profile"))
        write(profiles, to: "profiles")
    }

    func clearCatalog() {
        catalog = []
        incoming = []
        decisions = [:]
        matches = []
        chats = []
        for name in ["catalog", "incoming", "decisions", "matches", "chats"] {
            try? FileManager.default.removeItem(at: url(name))
        }
    }
}
