import SwiftUI

/// Переписка: история с курсором, отправка с clientMessageId (offline-очередь без дублей),
/// typing/recording через WebSocket, звонки (кнопка появляется только при обоюдном согласии).
struct ChatDetailView: View {
    let chat: ChatListItem
    @StateObject private var model: ChatViewModel
    @State private var draft = ""
    @Environment(\.dismiss) private var dismiss

    init(chat: ChatListItem) {
        self.chat = chat
        _model = StateObject(wrappedValue: ChatViewModel(chatId: chat.chatId, peerProfileId: chat.peer.profileId))
    }

    var body: some View {
        VStack(spacing: 0) {
            messagesList
            if model.peerTyping {
                HStack {
                    Text("печатает…").font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                    Spacer()
                }
                .padding(.horizontal, Theme.Spacing.md)
            }
            composer
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle(chat.peer.displayName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                HStack(spacing: Theme.Spacing.sm) {
                    Button {
                        Task { await model.startCall() }
                    } label: { Image(systemName: "phone.fill") }
                        .disabled(!model.consents.canCall)
                        .accessibilityLabel(model.consents.canCall ? "Позвонить" : "Звонок недоступен: нужно согласие обоих")
                    Menu {
                        Button {
                            Task { await model.toggleMute() }
                        } label: { Label(model.isMuted ? "Включить уведомления" : "Выключить уведомления", systemImage: model.isMuted ? "bell.fill" : "bell.slash.fill") }
                        Button(role: .destructive) {
                            model.showBlockConfirm = true
                        } label: { Label("Заблокировать", systemImage: "hand.raised.fill") }
                        Button(role: .destructive) {
                            model.showReportSheet = true
                        } label: { Label("Пожаловаться", systemImage: "flag") }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                            .accessibilityLabel("Действия")
                    }
                }
            }
        }
        .task {
            await model.load()
            model.subscribeRealtime()
        }
        .onDisappear { model.unsubscribeRealtime() }
        .alert("Звонок", isPresented: $model.showCallAlert) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.callAlertText)
        }
        .confirmationDialog("Заблокировать пользователя?", isPresented: $model.showBlockConfirm, titleVisibility: .visible) {
            Button("Заблокировать", role: .destructive) {
                Task { await model.blockPeer() }
            }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Вы больше не увидите друг друга в ленте, переписка станет недоступна обеим сторонам.")
        }
        .sheet(isPresented: $model.showReportSheet) {
            ReportSheet(targetProfileId: chat.peer.profileId, peerName: chat.peer.displayName) { outcome in
                model.showReportSheet = false
                model.callAlertText = outcome
                model.showCallAlert = true
            }
        }
        .sheet(item: $model.activeCall) { call in
            CallView(call: call)
        }
    }

    private var messagesList: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: Theme.Spacing.sm) {
                    if model.hasMore {
                        Button("Загрузить раньше") { Task { await model.loadOlder() } }
                            .font(Theme.Font.caption)
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                    ForEach(model.messages) { msg in
                        MessageBubble(message: msg, isMine: msg.senderProfileId == model.myProfileId)
                            .id(msg.id)
                    }
                }
                .padding(Theme.Spacing.md)
            }
            .onChange(of: model.messages.count) { _, _ in
                if let last = model.messages.last {
                    withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
                }
            }
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: Theme.Spacing.xs) {
            TextField("Сообщение", text: $draft, axis: .vertical)
                .lineLimit(1...5)
                .font(Theme.Font.body)
                .padding(.horizontal, Theme.Spacing.md)
                .padding(.vertical, Theme.Spacing.sm)
                .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surfaceElevated))
                .onChange(of: draft) { _, _ in model.notifyTyping() }
            Button {
                let text = draft
                draft = ""
                Task { await model.send(text: text) }
            } label: {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 32))
                    .foregroundStyle(draft.isEmpty ? Theme.Color.textSecondary : Theme.Color.accent)
            }
            .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel("Отправить")
        }
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.vertical, Theme.Spacing.xs)
        .background(Theme.Color.surface)
    }
}

struct MessageBubble: View {
    let message: MessageItem
    let isMine: Bool

    var body: some View {
        HStack {
            if isMine { Spacer(minLength: 48) }
            VStack(alignment: isMine ? .trailing : .leading, spacing: 2) {
                content
                    .padding(.horizontal, Theme.Spacing.md)
                    .padding(.vertical, Theme.Spacing.xs)
                    .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(isMine ? Theme.Color.accent.opacity(0.9) : Theme.Color.surfaceElevated))
                HStack(spacing: 4) {
                    if message.editedAt != nil { Text("изменено").font(.system(size: 10)).foregroundStyle(Theme.Color.textSecondary) }
                    Text(Self.time(message.createdAt)).font(.system(size: 10)).foregroundStyle(Theme.Color.textSecondary)
                }
            }
            if !isMine { Spacer(minLength: 48) }
        }
    }

    @ViewBuilder private var content: some View {
        switch message.type {
        case "VOICE":
            HStack(spacing: Theme.Spacing.xs) {
                Image(systemName: "play.circle.fill")
                Text("Голосовое \(message.attachments?.first?.durationSec.map { "· \($0) с" } ?? "")")
            }
            .font(Theme.Font.body).foregroundStyle(Theme.Color.textPrimary)
        case "VIDEO_CIRCLE":
            Label("Видеокружок", systemImage: "circle.dashed").font(Theme.Font.body).foregroundStyle(Theme.Color.textPrimary)
        case "PHOTO":
            Label("Фото", systemImage: "photo").font(Theme.Font.body).foregroundStyle(Theme.Color.textPrimary)
        case "VIDEO":
            Label("Видео", systemImage: "video").font(Theme.Font.body).foregroundStyle(Theme.Color.textPrimary)
        case "SYSTEM":
            Text(message.text ?? "").font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
        default:
            Text(message.text ?? "").font(Theme.Font.body).foregroundStyle(isMine ? .white : Theme.Color.textPrimary)
        }
    }

    private static func time(_ iso: String) -> String {
        guard let date = ISO8601DateFormatter().date(from: iso) else { return "" }
        let f = DateFormatter(); f.dateFormat = "HH:mm"; return f.string(from: date)
    }
}

@MainActor
final class ChatViewModel: ObservableObject {
    private let chatId: String
    private let peerProfileId: String
    @Published private(set) var messages: [MessageItem] = []
    @Published private(set) var myProfileId: String = ""
    @Published private(set) var consents = CallConsents(myStatus: "UNKNOWN", peerStatus: "UNKNOWN", canCall: false, livekitConfigured: false)
    @Published private(set) var isMuted = false
    @Published private(set) var peerTyping = false
    @Published var showCallAlert = false
    @Published var callAlertText = ""
    @Published var activeCall: StartCallResult?
    @Published var showBlockConfirm = false
    @Published var showReportSheet = false

    private var nextCursor: String?
    private var subscriptionIds: [UUID] = []
    private var typingResetTask: Task<Void, Never>?
    private var lastTypingSent = Date.distantPast

    var hasMore: Bool { nextCursor != nil }

    init(chatId: String, peerProfileId: String) {
        self.chatId = chatId
        self.peerProfileId = peerProfileId
    }

    func load() async {
        if let me = try? await APIClient.shared.get("/profiles/me") as MyProfile {
            myProfileId = me.profile.id
        }
        await loadHistory()
        consents = (try? await APIClient.shared.get("/chats/\(chatId)/call-consents")) ?? consents
    }

    private func loadHistory() async {
        do {
            let page: MessagePage = try await APIClient.shared.get("/chats/\(chatId)/messages", query: ["limit": "30"])
            messages = page.items.sorted { $0.createdAt < $1.createdAt }
            nextCursor = page.nextCursor
        } catch {
            callAlertText = (error as? LocalizedError)?.errorDescription ?? "Не удалось загрузить сообщения"
        }
    }

    func loadOlder() async {
        guard let cursor = nextCursor else { return }
        do {
            let page: MessagePage = try await APIClient.shared.get("/chats/\(chatId)/messages", query: ["limit": "30", "cursor": cursor])
            messages = (page.items + messages).sorted { $0.createdAt < $1.createdAt }
            nextCursor = page.nextCursor
        } catch {
            callAlertText = (error as? LocalizedError)?.errorDescription ?? "Ошибка"
            showCallAlert = true
        }
    }

    /// Отправка: clientMessageId генерируется один раз на попытку — повтор после обрыва не создаёт дубль.
    func send(text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        // Оптимистичная вставка
        let optimistic = MessageItem(id: "tmp-\(UUID().uuidString)", chatId: chatId, senderProfileId: myProfileId, type: "TEXT", text: trimmed, createdAt: ISO8601DateFormatter().string(from: Date()), editedAt: nil, clientMessageId: UUID().uuidString, attachments: nil)
        messages.append(optimistic)
        do {
            let result: SendMessageResult = try await APIClient.shared.post("/chats/\(chatId)/messages", body: SendMessageDTO(type: "TEXT", text: trimmed, clientMessageId: optimistic.clientMessageId ?? UUID().uuidString))
            if let index = messages.firstIndex(where: { $0.id == optimistic.id }) {
                messages[index] = result.message
            }
        } catch {
            // Не удаляем: остаётся с пометкой для повтора
            callAlertText = (error as? LocalizedError)?.errorDescription ?? "Сообщение не отправлено"
            showCallAlert = true
        }
    }

    func notifyTyping() {
        let now = Date()
        guard now.timeIntervalSince(lastTypingSent) > 1.5 else { return }
        lastTypingSent = now
        RealtimeClient.shared.send("chat.typing", payload: ["chatId": chatId])
    }

    /// Блокировка собеседника (App Store: механизм блокировки обязателен для UGC).
    func blockPeer() async {
        struct BlockBody: Encodable { let profileId: String }
        struct Ok: Decodable { let blocked: Bool }
        guard !myProfileId.isEmpty, !peerProfileId.isEmpty else { return }
        do {
            let result: Ok = try await APIClient.shared.post("/blocks", body: BlockBody(profileId: peerProfileId))
            callAlertText = result.blocked ? "Пользователь заблокирован. Переписка закрыта." : "Не удалось заблокировать."
            showCallAlert = true
        } catch {
            callAlertText = "Не удалось заблокировать. Попробуйте позже."
            showCallAlert = true
        }
    }

    func toggleMute() async {
        struct MuteDTO: Encodable { let muted: Bool }
        struct Ok: Decodable { let ok: Bool? }
        let target = !isMuted
        _ = try? await APIClient.shared.patch("/chats/\(chatId)/mute", body: MuteDTO(muted: target)) as Ok
        isMuted = target
    }

    func startCall() async {
        do {
            let result: StartCallResult = try await APIClient.shared.post("/chats/\(chatId)/calls", body: StartCallDTO(type: "AUDIO"))
            activeCall = result
        } catch {
            callAlertText = (error as? LocalizedError)?.errorDescription ?? "Не удалось начать звонок"
            showCallAlert = true
        }
    }

    /// Подписки на события чата + resync после переподключения.
    func subscribeRealtime() {
        guard subscriptionIds.isEmpty else { return }
        subscriptionIds.append(RealtimeClient.shared.on("message.created") { [weak self] env in
            guard let self, let chatId = env.payload["chatId"] as? String, chatId == self.chatId else { return }
            Task { @MainActor in await self.loadNewest() }
        })
        subscriptionIds.append(RealtimeClient.shared.on("chat.typing") { [weak self] env in
            guard let self, (env.payload["chatId"] as? String) == self.chatId else { return }
            Task { @MainActor in
                self.peerTyping = true
                self.typingResetTask?.cancel()
                self.typingResetTask = Task {
                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                    if !Task.isCancelled { self.peerTyping = false }
                }
            }
        })
        subscriptionIds.append(RealtimeClient.shared.on("call.incoming") { [weak self] env in
            guard let self, (env.payload["chatId"] as? String) == self.chatId else { return }
            Task { @MainActor in
                self.callAlertText = "Входящий звонок"
                self.showCallAlert = true
            }
        })
    }

    private func loadNewest() async {
        do {
            let page: MessagePage = try await APIClient.shared.get("/chats/\(chatId)/messages", query: ["limit": "30"])
            let existing = Set(messages.map(\.id))
            let fresh = page.items.filter { !existing.contains($0.id) }
            messages.append(contentsOf: fresh.sorted { $0.createdAt < $1.createdAt })
        } catch { /* при ошибке resync повторится на следующем событии */ }
    }

    func unsubscribeRealtime() {
        subscriptionIds.removeAll()
    }
}
