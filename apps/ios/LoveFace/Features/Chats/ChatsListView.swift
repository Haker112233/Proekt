import SwiftUI

/// Список переписок: непрочитанные, последнее сообщение, время, закреплённые сверху.
struct ChatsListView: View {
    @Environment(Session.self) private var session
    @State private var query = ""
    @State private var showMatchHint = false

    private var chats: [Chat] {
        let all = LocalStore.shared.chats.sorted { $0.lastActivity > $1.lastActivity }
        guard !query.isEmpty else { return all }
        return all.filter { $0.person.displayName.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        NavigationStack {
            Group {
                if chats.isEmpty {
                    EmptyStateView(
                        symbol: "bubble.left.and.bubble.right",
                        title: "Чатов пока нет",
                        message: "Переписка открывается после взаимной симпатии. Поставьте лайк — и, может быть, уже сегодня появится первый чат.",
                        actionTitle: "К знакомствам",
                        action: { session.selectTab(0) }
                    )
                } else {
                    list
                }
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Чаты")
            .searchable(text: $query, prompt: "Поиск по сообщениям")
            .onAppear { session.refreshCounts() }
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(chats) { chat in
                    NavigationLink {
                        ChatDetailView(chatID: chat.id)
                    } label: {
                        row(chat)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button {
                            LocalStore.shared.toggleMute(chatID: chat.id)
                            session.refreshCounts()
                        } label: {
                            Label(chat.isMuted ? "Включить уведомления" : "Отключить уведомления",
                                  systemImage: chat.isMuted ? "bell" : "bell.slash")
                        }
                        Button(role: .destructive) {
                            LocalStore.shared.deleteChat(id: chat.id)
                            session.refreshCounts()
                        } label: {
                            Label("Удалить чат", systemImage: "trash")
                        }
                    }
                    Divider().opacity(0.3).padding(.leading, 76)
                }
            }
        }
    }

    private func row(_ chat: Chat) -> some View {
        HStack(spacing: Theme.Spacing.sm) {
            ZStack(alignment: .bottomTrailing) {
                AvatarView(photoID: chat.person.mainPhotoID, name: chat.person.displayName, size: 56)
                if chat.person.isOnline {
                    Circle()
                        .fill(Theme.Color.success)
                        .frame(width: 12, height: 12)
                        .overlay(Circle().stroke(Theme.Color.background, lineWidth: 2))
                }
            }

            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(chat.person.displayName)
                        .font(Theme.Font.headline)
                        .foregroundStyle(Theme.Color.textPrimary)
                    if chat.isMuted {
                        Image(systemName: "bell.slash.fill")
                            .font(.system(size: 10))
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                    Spacer()
                    Text(chat.lastActivity.formatted(.relative(presentation: .named)))
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                HStack {
                    Text(chat.lastMessage?.text ?? "Совпадение — напишите первым")
                        .font(Theme.Font.caption)
                        .foregroundStyle(chat.unreadCount > 0 ? Theme.Color.textPrimary : Theme.Color.textSecondary)
                        .lineLimit(1)
                    Spacer()
                    if chat.unreadCount > 0 {
                        Text("\(chat.unreadCount)")
                            .font(Theme.Font.caption2)
                            .foregroundStyle(.white)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(Theme.Color.accent))
                    }
                }
            }
        }
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.vertical, Theme.Spacing.sm)
        .contentShape(Rectangle())
    }
}
