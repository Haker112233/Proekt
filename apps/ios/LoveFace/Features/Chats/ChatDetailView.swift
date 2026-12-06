import SwiftUI

/// Переписка: сообщения, отметка о прочтении, меню (уведомления, жалоба, блокировка),
/// быстрые ответы в пустом чате — чтобы было просто начать разговор.
struct ChatDetailView: View {
    let chatID: String
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @State private var showReport = false
    @State private var showBlockConfirm = false
    @State private var showDetails = false
    @State private var scrollID: String?

    private var chat: Chat? { LocalStore.shared.chat(id: chatID) }

    var body: some View {
        VStack(spacing: 0) {
            if let chat {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: Theme.Spacing.xs) {
                            matchHeader(chat)
                            ForEach(chat.messages) { message in
                                MessageBubble(message: message, avatarID: chat.person.mainPhotoID)
                                    .id(message.id)
                            }
                            if chat.messages.isEmpty { starters(chat) }
                        }
                        .padding(Theme.Spacing.md)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: chat.messages.count) { _, _ in
                        if let last = chat.messages.last {
                            withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
                        }
                    }
                    .onAppear {
                        if let last = chat.messages.last { scrollID = last.id }
                        LocalStore.shared.markRead(chatID: chatID)
                        session.refreshCounts()
                    }
                }
                composer(chat)
            } else {
                EmptyStateView(symbol: "bubble.left", title: "Чат не найден", message: "Возможно, переписка удалена.")
            }
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle(chat?.person.displayName ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        LocalStore.shared.toggleMute(chatID: chatID)
                        session.refreshCounts()
                    } label: {
                        Label((chat?.isMuted ?? false) ? "Включить уведомления" : "Отключить уведомления",
                              systemImage: (chat?.isMuted ?? false) ? "bell" : "bell.slash")
                    }
                    Button { showReport = true } label: {
                        Label("Пожаловаться", systemImage: "exclamationmark.bubble")
                    }
                    Button(role: .destructive) { showBlockConfirm = true } label: {
                        Label("Заблокировать", systemImage: "hand.raised")
                    }
                    Button(role: .destructive) {
                        LocalStore.shared.deleteChat(id: chatID)
                        session.refreshCounts()
                        dismiss()
                    } label: {
                        Label("Удалить чат", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .confirmationDialog("Что не так с человеком?", isPresented: $showReport, titleVisibility: .visible) {
            ForEach(ReportReason.allCases) { reason in
                Button(reason.title) {
                    if let person = chat?.person {
                        LocalStore.shared.report(person: person, reason: reason.rawValue)
                        session.refreshCounts()
                        dismiss()
                    }
                }
            }
            Button("Отмена", role: .cancel) {}
        }
        .alert("Заблокировать \(chat?.person.displayName ?? "")?", isPresented: $showBlockConfirm) {
            Button("Заблокировать", role: .destructive) {
                if let person = chat?.person {
                    LocalStore.shared.block(person: person)
                    session.refreshCounts()
                    dismiss()
                }
            }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Человек исчезнет из ленты и симпатий, переписка закроется.")
        }
    }

    // MARK: Шапка и быстрые ответы

    private func matchHeader(_ chat: Chat) -> some View {
        VStack(spacing: Theme.Spacing.sm) {
            AvatarView(photoID: chat.person.mainPhotoID, name: chat.person.displayName, size: 84)
            Text("Вы совпали — самое время поздороваться.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Spacing.lg)
    }

    private func starters(_ chat: Chat) -> some View {
        VStack(spacing: Theme.Spacing.xs) {
            ForEach(startersFor(chat), id: \.self) { text in
                Button {
                    send(text)
                } label: {
                    HStack {
                        Text(text).font(Theme.Font.body)
                        Spacer()
                        Image(systemName: "arrow.up.circle.fill")
                            .foregroundStyle(Theme.Color.accent)
                    }
                    .padding(Theme.Spacing.md)
                    .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.top, Theme.Spacing.sm)
    }

    private func startersFor(_ chat: Chat) -> [String] {
        let name = chat.person.displayName
        var lines = ["Привет, \(name)! Как проходит день?"]
        if let interest = chat.person.interests.first {
            lines.append("Вижу, тебе нравится «\(interest.title)» — расскажи, что любишь больше всего?")
        }
        if !chat.person.city.isEmpty {
            lines.append("Ты из \(chat.person.city)? Я тоже рядом — давай познакомимся.")
        }
        return lines
    }

    // MARK: Ввод

    private func composer(_ chat: Chat) -> some View {
        HStack(alignment: .bottom, spacing: Theme.Spacing.xs) {
            TextField("Сообщение", text: $draft, axis: .vertical)
                .lineLimit(1...5)
                .font(Theme.Font.body)
                .padding(.horizontal, Theme.Spacing.md)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: Theme.Radius.xl).fill(Theme.Color.surfaceElevated))
            Button {
                send(draft)
            } label: {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 34))
                    .foregroundStyle(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                     ? Theme.Color.textSecondary : Theme.Color.accent)
            }
            .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel("Отправить")
        }
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.vertical, Theme.Spacing.xs)
        .background(Theme.Color.background)
    }

    private func send(_ text: String) {
        LocalStore.shared.send(text, in: chatID)
        draft = ""
        session.refreshCounts()
    }
}

/// Пузырь сообщения: мои справа с градиентом, чужие слева с аватаром.
struct MessageBubble: View {
    let message: ChatMessage
    let avatarID: String?

    private var isMine: Bool { message.senderID == "me" }

    var body: some View {
        HStack(alignment: .bottom, spacing: Theme.Spacing.xs) {
            if isMine { Spacer(minLength: 60) }

            if !isMine {
                AvatarView(photoID: avatarID, name: "?", size: 28)
            }

            VStack(alignment: isMine ? .trailing : .leading, spacing: 3) {
                Text(message.text)
                    .font(Theme.Font.body)
                    .foregroundStyle(isMine ? .white : Theme.Color.textPrimary)
                    .padding(.horizontal, Theme.Spacing.md)
                    .padding(.vertical, 10)
                    .background(
                        Group {
                            if isMine {
                                Theme.Color.accentGradient
                            } else {
                                Theme.Color.surfaceElevated
                            }
                        }
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                Text(message.createdAt.formatted(date: .omitted, time: .shortened))
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
                    .padding(.horizontal, 4)
            }

            if !isMine { Spacer(minLength: 60) }
        }
    }
}
