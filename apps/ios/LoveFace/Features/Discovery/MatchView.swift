import SwiftUI

/// Карточка совпадения: не на весь экран — аккуратный баннер с фейерверком
/// и двумя кнопками («В чат» и «Продолжить»). Надоедливые простыни убраны.
struct MatchCard: View {
    let person: Person
    var onChat: (() -> Void)?
    var onContinue: () -> Void
    @Environment(Session.self) private var session
    @State private var appeared = false

    var body: some View {
        ZStack {
            FireworksView(isActive: appeared)

            VStack(spacing: Theme.Spacing.sm) {
                Text("Это взаимно!")
                    .font(.system(size: 22, weight: .heavy, design: .rounded))
                    .foregroundStyle(.white)

                HStack(spacing: -14) {
                    AvatarView(photoID: session.profile?.photoIDs.first,
                               name: session.profile?.displayName ?? "Вы", size: 64)
                        .overlay(Circle().stroke(Theme.Color.accent, lineWidth: 2))
                    AvatarView(photoID: person.mainPhotoID, name: person.displayName, size: 64)
                        .overlay(Circle().stroke(Theme.Color.accent, lineWidth: 2))
                }

                Text("Вы понравились друг другу")
                    .font(Theme.Font.caption)
                    .foregroundStyle(.white.opacity(0.85))

                HStack(spacing: Theme.Spacing.xs) {
                    Button("В чат") { onChat?() }
                        .buttonStyle(CompactPrimaryButtonStyle())
                    Button("Дальше") { onContinue() }
                        .buttonStyle(SecondaryButtonStyle(compact: true))
                }
                .padding(.top, 2)
            }
            .padding(.horizontal, Theme.Spacing.lg)
            .padding(.vertical, Theme.Spacing.md)
            .background(
                RoundedRectangle(cornerRadius: Theme.Radius.xl, style: .continuous)
                    .fill(Theme.Color.surface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Theme.Radius.xl, style: .continuous)
                            .stroke(Theme.Color.accent.opacity(0.45), lineWidth: 1)
                    )
            )
            .scaleEffect(appeared ? 1 : 0.85)
            .opacity(appeared ? 1 : 0)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Theme.Spacing.md)
        .onAppear {
            withAnimation(.spring(response: 0.45, dampingFraction: 0.7)) { appeared = true }
        }
    }
}

/// Экран «Совпадения»: список взаимных симпатий.
struct MatchesView: View {
    @Environment(Session.self) private var session
    @State private var query = ""

    private var matches: [Match] {
        let all = LocalStore.shared.matches
        guard !query.isEmpty else { return all }
        return all.filter { $0.person.displayName.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        ScrollView {
            if matches.isEmpty {
                EmptyStateView(
                    symbol: "heart.slash",
                    title: "Совпадений пока нет",
                    message: "Когда человек ответит вам взаимностью, он появится здесь — и сразу можно будет написать."
                )
            } else {
                LazyVStack(spacing: Theme.Spacing.sm) {
                    ForEach(matches) { match in
                        NavigationLink {
                            ChatDetailView(chatID: match.chatID)
                        } label: {
                            HStack(spacing: Theme.Spacing.sm) {
                                AvatarView(photoID: match.person.mainPhotoID, name: match.person.displayName, size: 56)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(match.person.displayName)
                                        .font(Theme.Font.headline)
                                        .foregroundStyle(Theme.Color.textPrimary)
                                    Text("Совпадение \(match.createdAt.formatted(.relative(presentation: .named)))")
                                        .font(Theme.Font.caption)
                                        .foregroundStyle(Theme.Color.textSecondary)
                                }
                                Spacer()
                                Image(systemName: "bubble.left.fill")
                                    .foregroundStyle(Theme.Color.accent)
                            }
                            .cardStyle()
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(Theme.Spacing.md)
            }
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle("Совпадения (\(LocalStore.shared.matches.count))")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "Найти человека")
    }
}
