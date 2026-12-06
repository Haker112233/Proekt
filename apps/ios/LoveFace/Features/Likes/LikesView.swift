import SwiftUI

/// Входящие симпатии: кто лайкнул вас. Можно ответить взаимностью (мэтч)
/// или пропустить. Суперлайки отмечены звёздочкой и показываются первыми.
struct LikesView: View {
    @Environment(Session.self) private var session
    @State private var segment = 0
    @State private var lastMatch: Person?
    @State private var selectedPerson: Person?

    private var store: LocalStore { .shared }

    private var likes: [IncomingLike] {
        store.incoming.sorted { lhs, rhs in
            if lhs.isSuperLike != rhs.isSuperLike { return lhs.isSuperLike }
            return lhs.createdAt > rhs.createdAt
        }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.Color.background.ignoresSafeArea()

                if segment == 0 {
                    likesContent
                } else {
                    outgoingContent
                }
            }
            .safeAreaInset(edge: .top) {
                VKSegment(selection: $segment, items: ["Я нравлюсь (\(likes.count))", "От меня"])
                    .padding(.horizontal, Theme.Spacing.md)
                    .padding(.vertical, Theme.Spacing.xs)
                    .background(Theme.Color.background)
            }
            .navigationTitle("Симпатии")
            .navigationBarTitleDisplayMode(.inline)
            .sheet(item: $selectedPerson) { person in
                PersonDetailsSheet(person: person, showActions: true, onDecision: { decision in
                    if let like = likes.first(where: { $0.person.id == person.id }) {
                        respond(like, like: decision == .like)
                    }
                    selectedPerson = nil
                })
            }
            .overlay(alignment: .top) {
                if let person = lastMatch {
                    MatchCard(person: person,
                              onChat: {
                                  if let chat = LocalStore.shared.chats.first(where: { $0.person.id == person.id }) {
                                      session.selectTab(2)
                                      session.openChatID = chat.id
                                  }
                                  lastMatch = nil
                              },
                              onContinue: { lastMatch = nil })
                        .padding(.top, Theme.Spacing.xs)
                        .transition(.move(edge: .top).combined(with: .opacity))
                        .zIndex(10)
                }
            }
            .animation(.spring(response: 0.4, dampingFraction: 0.8), value: lastMatch?.id)
        }
    }

    // MARK: Входящие

    private var likesContent: some View {
        Group {
            if likes.isEmpty {
                EmptyStateView(
                    symbol: "heart",
                    title: "Пока тихо",
                    message: "Но так бывает недолго: заполненная анкета с фото получает симпатии в первый же день."
                )
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: Theme.Spacing.sm),
                                        GridItem(.flexible(), spacing: Theme.Spacing.sm)],
                              spacing: Theme.Spacing.sm) {
                        ForEach(likes) { like in
                            likeCard(like)
                        }
                    }
                    .padding(Theme.Spacing.md)
                }
            }
        }
    }

    private func likeCard(_ like: IncomingLike) -> some View {
        ZStack(alignment: .bottom) {
            ProfilePhoto(photoID: like.person.mainPhotoID)
                .frame(height: 240)
                .frame(maxWidth: .infinity)
                .clipped()

            LinearGradient(colors: [.clear, .black.opacity(0.85)], startPoint: .center, endPoint: .bottom)

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text("\(like.person.displayName), \(like.person.age)")
                        .font(Theme.Font.bodyStrong)
                        .foregroundStyle(.white)
                    if like.isSuperLike {
                        Image(systemName: "star.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.star)
                    }
                }
                Text(like.person.city)
                    .font(Theme.Font.caption2)
                    .foregroundStyle(.white.opacity(0.8))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Theme.Spacing.sm)
        }
        .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.lg))
        .overlay(alignment: .bottom) {
            HStack(spacing: Theme.Spacing.xs) {
                Button {
                    respond(like, like: false)
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.black)
                        .frame(width: 48, height: 36)
                        .background(Capsule().fill(Theme.Color.white))
                }
                .accessibilityLabel("Пропустить")

                Button {
                    respond(like, like: true)
                } label: {
                    Image(systemName: "heart")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.black)
                        .frame(width: 48, height: 36)
                        .background(Capsule().fill(Theme.Color.white))
                }
                .accessibilityLabel("Ответить взаимностью")
            }
            .padding(.bottom, 8)
        }
        .onTapGesture { selectedPerson = like.person }
        .contextMenu {
            Button {
                respond(like, like: true)
            } label: { Label("Ответить взаимностью", systemImage: "heart.fill") }
            Button(role: .destructive) {
                respond(like, like: false)
            } label: { Label("Пропустить", systemImage: "xmark") }
        }
    }

    // MARK: Исходящие

    private var outgoingContent: some View {
        ScrollView {
            if store.matches.isEmpty {
                EmptyStateView(
                    symbol: "paperplane",
                    title: "Симпатий пока нет",
                    message: "Листайте ленту и ставьте лайки — взаимные появятся во вкладке «Совпадения»."
                )
            } else {
                VStack(spacing: Theme.Spacing.sm) {
                    SectionTitle(text: "Взаимные")
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(store.matches) { match in
                        NavigationLink { ChatDetailView(chatID: match.chatID) } label: {
                            HStack(spacing: Theme.Spacing.sm) {
                                AvatarView(photoID: match.person.mainPhotoID, name: match.person.displayName, size: 52)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(match.person.displayName).font(Theme.Font.headline)
                                    Text("Можно писать").font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(Theme.Color.textSecondary)
                            }
                            .cardStyle()
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(Theme.Spacing.md)
            }
        }
    }

    private func respond(_ like: IncomingLike, like isLike: Bool) {
        let willMatch = isLike
        store.decide(like.person, isLike ? .like : .skip)
        store.removeIncoming(like)
        session.refreshCounts()
        if willMatch { lastMatch = like.person }
    }
}
