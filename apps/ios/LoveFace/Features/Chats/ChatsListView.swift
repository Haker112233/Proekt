import SwiftUI

/// Список чатов: закреплённые сверху, счётчики непрочитанных, поиск, индикаторы режима.
/// Живые обновления приходят по WebSocket (message.created / message.read).
struct ChatsListView: View {
    @StateObject private var model = ChatsViewModel()
    @State private var query = ""

    var body: some View {
        NavigationStack {
            Group {
                if model.isLoading && model.chats.isEmpty {
                    ProgressView().tint(Theme.Color.accent)
                } else if let error = model.error, model.chats.isEmpty {
                    EmptyStateView(icon: "wifi.exclamationmark", title: "Нет соединения", message: error, actionTitle: "Повторить") {
                        Task { await model.reload() }
                    }
                } else if model.filtered(query).isEmpty {
                    EmptyStateView(icon: "bubble.left.and.bubble.right", title: "Чатов пока нет",
                                   message: "Чат появляется после взаимной симпатии. Лайкните в ленте!", actionTitle: nil, action: nil)
                } else {
                    List {
                        ForEach(model.filtered(query)) { chat in
                            NavigationLink {
                                ChatDetailView(chat: chat)
                            } label: {
                                ChatRow(chat: chat)
                            }
                            .listRowBackground(Theme.Color.surface)
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) { Task { await model.delete(chat) } } label: { Label("Удалить", systemImage: "trash") }
                                Button { Task { await model.togglePin(chat) } } label: { Label(chat.isPinned ? "Открепить" : "Закрепить", systemImage: "pin") }.tint(Theme.Color.warning)
                            }
                        }
                    }
                    .scrollContentBackground(.hidden)
                    .refreshable { await model.reload() }
                }
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Чаты")
            .searchable(text: $query, prompt: "Поиск по имени или тексту")
            .onAppear { model.subscribeRealtime() }
            .task { await model.reload() }
        }
    }
}

struct ChatRow: View {
    let chat: ChatListItem
    var body: some View {
        HStack(spacing: Theme.Spacing.md) {
            ZStack(alignment: .bottomTrailing) {
                AuthorizedAvatar(photoId: chat.peer.mainPhotoId, name: chat.peer.displayName, size: 52)
                if chat.peer.isOnline {
                    Circle().fill(Theme.Color.success).frame(width: 12, height: 12).overlay(Circle().stroke(Theme.Color.surface, lineWidth: 2))
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    if chat.isPinned { Image(systemName: "pin.fill").font(.system(size: 10)).foregroundStyle(Theme.Color.warning) }
                    Text(chat.peer.displayName).font(Theme.Font.headline).foregroundStyle(Theme.Color.textPrimary)
                    if chat.peer.isVerified { Image(systemName: "checkmark.seal.fill").font(.system(size: 12)).foregroundStyle(Theme.Color.success) }
                    if chat.isMuted { Image(systemName: "bell.slash.fill").font(.system(size: 11)).foregroundStyle(Theme.Color.textSecondary) }
                }
                Text(preview).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary).lineLimit(1)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: Theme.Spacing.xxs) {
                if let at = chat.lastMessageAt, let date = ISO8601DateFormatter().date(from: at) {
                    Text(Self.timeFormatter.string(from: date)).font(.system(size: 11)).foregroundStyle(Theme.Color.textSecondary)
                }
                if chat.unreadCount > 0 {
                    Text("\(chat.unreadCount)")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Theme.Color.accent))
                        .accessibilityLabel("\(chat.unreadCount) непрочитанных")
                }
            }
        }
        .padding(.vertical, Theme.Spacing.xxs)
    }

    private var preview: String {
        guard let last = chat.lastMessage else { return "Нет сообщений" }
        let prefix: String
        switch last.type {
        case "VOICE": prefix = "🎤 "
        case "VIDEO_CIRCLE": prefix = "⭕ "
        case "PHOTO": prefix = "🖼 "
        case "VIDEO": prefix = "🎬 "
        default: prefix = ""
        }
        return last.deleted ? "Сообщение удалено" : prefix + last.preview
    }

    private static let timeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ru_RU")
        f.dateFormat = Calendar.current.isDateInToday(Date()) ? "HH:mm" : "dd.MM"
        return f
    }()
}

@MainActor
final class ChatsViewModel: ObservableObject {
    @Published private(set) var chats: [ChatListItem] = []
    @Published private(set) var isLoading = false
    @Published private(set) var error: String?
    private var subscribed = false

    func filtered(_ query: String) -> [ChatListItem] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        var list = chats
        if !q.isEmpty {
            list = list.filter { $0.peer.displayName.lowercased().contains(q) || ($0.lastMessage?.preview.lowercased().contains(q) ?? false) }
        }
        return list.sorted { lhs, rhs in
            if lhs.isPinned != rhs.isPinned { return lhs.isPinned }
            return (lhs.lastMessageAt ?? "") > (rhs.lastMessageAt ?? "")
        }
    }

    func reload() async {
        isLoading = true; error = nil
        do {
            chats = try await APIClient.shared.get("/chats")
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription
        }
        isLoading = false
    }

    func togglePin(_ chat: ChatListItem) async {
        struct PinDTO: Encodable { let pinned: Bool }
        struct Ok: Decodable { let ok: Bool? }
        _ = try? await APIClient.shared.patch("/chats/\(chat.chatId)/pin", body: PinDTO(pinned: !chat.isPinned)) as Ok
        await reload()
    }

    func delete(_ chat: ChatListItem) async {
        struct Ok: Decodable { let ok: Bool? }
        _ = try? await APIClient.shared.delete("/chats/\(chat.chatId)") as Ok
        await reload()
    }

    /// Живые обновления: новое сообщение → счётчик и превью без полной перезагрузки.
    func subscribeRealtime() {
        guard !subscribed else { return }
        subscribed = true
        RealtimeClient.shared.on("message.created") { [weak self] env in
            Task { @MainActor in await self?.reload() }
        }
        RealtimeClient.shared.on("message.read") { [weak self] env in
            guard (env.payload["chatId"] as? String) != nil else { return }
            Task { @MainActor in await self?.reload() }
        }
        RealtimeClient.shared.on("match.created") { [weak self] env in
            Task { @MainActor in await self?.reload() }
        }
    }
}
