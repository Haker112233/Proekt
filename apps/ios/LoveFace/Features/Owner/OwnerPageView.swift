import SwiftUI
import PhotosUI

/// Публичная страница создателя приложения — как страничка в соцсети.
///
/// Есть только у аккаунта владельца (номер +79834514458). Остальные пользователи
/// видят страницу в режиме просмотра: могут подписаться, лайкать посты и комментировать.
struct OwnerPageView: View {
    @Environment(Session.self) private var session

    @State private var tab = 0
    @State private var showComposer = false
    @State private var commentPost: OwnerPost?
    @State private var commentText = ""
    @State private var showSubscribers = false
    @State private var pageLoaded = false

    private var store: LocalStore { .shared }
    private var isOwner: Bool { AdminSettings.isOwner(store.profile?.phone ?? "") }
    private var profile: UserProfile? { store.profile }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                header
                stats
                ownerTools
                if !store.ownerPosts.isEmpty { pinnedOrFeed } else { emptyPosts }
            }
            .padding(.bottom, Theme.Spacing.xl)
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .dismissKeyboardOnTap()
        .navigationTitle("Страница создателя")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if isOwner {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showComposer = true } label: {
                        Image(systemName: "plus.circle.fill").foregroundStyle(Theme.Color.accent)
                    }
                    .accessibilityLabel("Новый пост")
                }
            }
        }
        .sheet(isPresented: $showComposer) { PostComposerSheet() }
        .sheet(isPresented: $showSubscribers) { SubscribersSheet() }
        .alert("Комментарий", isPresented: Binding(
            get: { commentPost != nil },
            set: { if !$0 { commentPost = nil; commentText = "" } }
        )) {
            TextField("Написать комментарий", text: $commentText)
            Button("Отправить") {
                if let post = commentPost {
                    store.addComment(commentText, postID: post.id,
                                     author: profile?.displayName ?? "Гость")
                }
                commentText = ""
                commentPost = nil
            }
            Button("Отмена", role: .cancel) { commentText = "" }
        }
    }

    // MARK: Шапка

    private var header: some View {
        ZStack(alignment: .bottomLeading) {
            LinearGradient(colors: [Theme.Color.accent.opacity(0.55), Theme.Color.surface],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
                .frame(height: 120)

            HStack(alignment: .bottom, spacing: Theme.Spacing.sm) {
                AvatarView(photoID: profile?.photoIDs.first,
                           name: profile?.displayName ?? "LoveFace", size: 88)
                    .overlay(Circle().stroke(Theme.Color.accent, lineWidth: 3))

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 4) {
                        Text(profile?.displayName.isEmpty == false ? (profile?.displayName ?? "") : "LoveFace")
                            .font(Theme.Font.title2)
                            .foregroundStyle(.white)
                        Image(systemName: "checkmark.seal.fill")
                            .foregroundStyle(Theme.Color.star)
                    }
                    Text("Создатель LoveFace")
                        .font(Theme.Font.caption)
                        .foregroundStyle(.white.opacity(0.85))
                    Text(profile?.city ?? "Москва")
                        .font(Theme.Font.caption2)
                        .foregroundStyle(.white.opacity(0.7))
                }
                Spacer()
            }
            .padding(.horizontal, Theme.Spacing.md)
            .offset(y: 44)
        }
        .padding(.bottom, 52)
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.top, Theme.Spacing.xs)
    }

    // MARK: Счётчики и ссылка

    private var stats: some View {
        VStack(spacing: Theme.Spacing.sm) {
            HStack(spacing: 0) {
                statItem("\(store.ownerPosts.count)", "постов")
                Divider().frame(height: 32).overlay(Theme.Color.border)
                Button { showSubscribers = true } label: {
                    statItem("\(store.subscribers.count)", "подписчиков")
                }
                .buttonStyle(.plain)
                Divider().frame(height: 32).overlay(Theme.Color.border)
                statItem("\(store.ownerPosts.reduce(0) { $0 + $1.likes })", "лайков")
            }
            .padding(.vertical, Theme.Spacing.sm)
            .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surface))

            // Ссылка на анкету профиля.
            HStack(spacing: Theme.Spacing.xs) {
                Image(systemName: "link")
                    .foregroundStyle(Theme.Color.accentSoft)
                Text(profileLink)
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textPrimary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                Spacer()
                Button {
                    UIPasteboard.general.string = profileLink
                    session.showToast("Ссылка на анкету скопирована")
                } label: {
                    Image(systemName: "doc.on.doc").foregroundStyle(Theme.Color.accent)
                }
                ShareLink(item: profileLink) {
                    Image(systemName: "square.and.arrow.up").foregroundStyle(Theme.Color.accent)
                }
            }
            .padding(Theme.Spacing.sm)
            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
        }
        .padding(.horizontal, Theme.Spacing.md)
    }

    private var profileLink: String {
        LocalStore.shared.profileLink(for: profile)
    }

    private func statItem(_ value: String, _ title: String) -> some View {
        VStack(spacing: 2) {
            Text(value).font(Theme.Font.headline).foregroundStyle(Theme.Color.textPrimary)
            Text(title).font(Theme.Font.caption2).foregroundStyle(Theme.Color.textSecondary)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: Инструменты владельца

    @ViewBuilder
    private var ownerTools: some View {
        if isOwner {
            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                Button {
                    showComposer = true
                } label: {
                    Label("Новый пост", systemImage: "plus.circle.fill")
                }
                .buttonStyle(CompactPrimaryButtonStyle())

                Text("Это ваша страница — посты видят все пользователи. Долгое нажатие на пост: закрепить или удалить.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            .padding(.horizontal, Theme.Spacing.md)
        } else {
            Button {
                store.subscribe(name: profile?.displayName ?? "Гость", city: profile?.city ?? "")
                session.showToast("Вы подписались на создателя")
            } label: {
                Label(store.subscribers.contains(where: { $0.displayName == (profile?.displayName ?? "") })
                      ? "Вы подписаны" : "Подписаться",
                      systemImage: store.subscribers.contains(where: { $0.displayName == (profile?.displayName ?? "") })
                      ? "checkmark.circle.fill" : "plus.circle")
            }
            .buttonStyle(CompactPrimaryButtonStyle())
            .padding(.horizontal, Theme.Spacing.md)
        }
    }

    // MARK: Посты

    private var pinnedOrFeed: some View {
        VStack(spacing: Theme.Spacing.md) {
            ForEach(store.ownerPosts) { post in
                PostCard(post: post,
                         isOwner: isOwner,
                         isLiked: store.likedPostIDs.contains(post.id),
                         onLike: { _ = store.togglePostLike(id: post.id) },
                         onComment: { commentPost = post },
                         onPin: { store.togglePostPin(id: post.id) },
                         onDelete: { store.deleteOwnerPost(id: post.id) })
            }
        }
        .padding(.horizontal, Theme.Spacing.md)
    }

    private var emptyPosts: some View {
        VStack(spacing: Theme.Spacing.sm) {
            Image(systemName: "text.bubble")
                .font(.system(size: 36))
                .foregroundStyle(Theme.Color.accentSoft)
            Text("Постов пока нет")
                .font(Theme.Font.headline)
            Text(isOwner
                 ? "Нажмите «Новый пост» — расскажите о приложении или поделитесь фото."
                 : "Создатель скоро что-нибудь опубликует.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(Theme.Spacing.xl)
        .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surface))
        .padding(.horizontal, Theme.Spacing.md)
    }
}

// MARK: - Карточка поста

struct PostCard: View {
    let post: OwnerPost
    let isOwner: Bool
    let isLiked: Bool
    var onLike: () -> Void
    var onComment: () -> Void
    var onPin: () -> Void
    var onDelete: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            HStack(spacing: Theme.Spacing.xs) {
                Image(systemName: "sparkles")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 28, height: 28)
                    .background(Circle().fill(Theme.Color.accentGradient))
                VStack(alignment: .leading, spacing: 1) {
                    Text("LoveFace").font(Theme.Font.captionBold)
                    Text(post.createdAt.formatted(.relative(presentation: .named)))
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                Spacer()
                if post.isPinned {
                    Label("закреплён", systemImage: "pin.fill")
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.accentSoft)
                }
                if isOwner {
                    Menu {
                        Button { onPin() } label: {
                            Label(post.isPinned ? "Открепить" : "Закрепить", systemImage: "pin")
                        }
                        Button(role: .destructive) { onDelete() } label: {
                            Label("Удалить пост", systemImage: "trash")
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.textSecondary)
                            .frame(width: 32, height: 32)
                            .contentShape(Rectangle())
                    }
                }
            }

            if !post.text.isEmpty {
                Text(post.text)
                    .font(Theme.Font.body)
                    .foregroundStyle(Theme.Color.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if post.photoIDs.count == 1, let only = post.photoIDs.first {
                ProfilePhoto(photoID: only)
                    .frame(height: 240)
                    .frame(maxWidth: .infinity)
                    .clipped()
                    .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.sm))
            } else if !post.photoIDs.isEmpty {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 4), GridItem(.flexible(), spacing: 4)],
                          spacing: 4) {
                    ForEach(post.photoIDs.prefix(4), id: \.self) { id in
                        ProfilePhoto(photoID: id)
                            .frame(height: 130)
                            .frame(maxWidth: .infinity)
                            .clipped()
                            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.sm))
                    }
                }
            }

            HStack(spacing: Theme.Spacing.md) {
                Button(action: onLike) {
                    Label("\(post.likes)", systemImage: isLiked ? "heart.fill" : "heart")
                        .foregroundStyle(isLiked ? Theme.Color.accent : Theme.Color.textSecondary)
                }
                Button(action: onComment) {
                    Label("\(post.comments.count)", systemImage: "bubble.right")
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                Spacer()
            }
            .font(Theme.Font.captionBold)

            if let last = post.comments.last {
                HStack(alignment: .top, spacing: 4) {
                    Text(last.author).font(Theme.Font.captionBold).foregroundStyle(Theme.Color.textPrimary)
                    Text(last.text).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(Theme.Spacing.md)
        .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surface))
    }
}

// MARK: - Новый пост

struct PostComposerSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var photoIDs: [String] = []
    @State private var pickerItems: [PhotosPickerItem] = []

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                    TextField("Что нового?", text: $text, axis: .vertical)
                        .lineLimit(4...10)
                        .font(Theme.Font.body)
                        .padding(Theme.Spacing.md)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))

                    PhotosPicker(selection: $pickerItems, maxSelectionCount: 4, matching: .images) {
                        Label("Добавить фото", systemImage: "photo.on.rectangle")
                    }
                    .buttonStyle(SecondaryButtonStyle())

                    if !photoIDs.isEmpty {
                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: Theme.Spacing.xs) {
                            ForEach(photoIDs, id: \.self) { id in
                                ProfilePhoto(photoID: id)
                                    .frame(height: 120)
                                    .frame(maxWidth: .infinity)
                                    .clipped()
                                    .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.sm))
                            }
                        }
                    }
                }
                .padding(Theme.Spacing.md)
            }
            .background(Theme.Color.background.ignoresSafeArea())
        .dismissKeyboardOnTap()
            .navigationTitle("Новый пост")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Отмена") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Опубликовать") {
                        LocalStore.shared.addOwnerPost(OwnerPost(
                            id: UUID().uuidString,
                            text: text.trimmingCharacters(in: .whitespacesAndNewlines),
                            photoIDs: photoIDs,
                            createdAt: Date(),
                            likes: 0,
                            isPinned: false,
                            comments: []
                        ))
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.accent)
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && photoIDs.isEmpty)
                }
            }
            .onChange(of: pickerItems) { _, items in
                Task { await load(items) }
            }
        }
        .preferredColorScheme(.dark)
    }

    private func load(_ items: [PhotosPickerItem]) async {
        for item in items {
            guard let data = try? await item.loadTransferable(type: Data.self),
                  let image = UIImage(data: data),
                  let id = PhotoStore.shared.save(image) else { continue }
            photoIDs.append(id)
        }
        pickerItems = []
    }
}

// MARK: - Подписчики

struct SubscribersSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if LocalStore.shared.subscribers.isEmpty {
                    Text("Пока никого. Подписчики появятся, когда люди зайдут на страницу.")
                        .font(Theme.Font.caption)
                        .foregroundStyle(Theme.Color.textSecondary)
                        .listRowBackground(Theme.Color.surface)
                }
                ForEach(LocalStore.shared.subscribers) { subscriber in
                    HStack(spacing: Theme.Spacing.sm) {
                        AvatarView(photoID: nil, name: subscriber.displayName, size: 40)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(subscriber.displayName).font(Theme.Font.bodyStrong)
                            Text(subscriber.city.isEmpty ? "Город не указан" : subscriber.city)
                                .font(Theme.Font.caption2)
                                .foregroundStyle(Theme.Color.textSecondary)
                        }
                        Spacer()
                        Text(subscriber.subscribedAt.formatted(.relative(presentation: .named)))
                            .font(Theme.Font.caption2)
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                    .listRowBackground(Theme.Color.surface)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.Color.background.ignoresSafeArea())
        .dismissKeyboardOnTap()
            .navigationTitle("Подписчики")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Закрыть") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}
