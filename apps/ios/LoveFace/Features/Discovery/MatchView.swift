import SwiftUI

/// Экран совпадения — ключевой вау-момент приложений знакомств.
struct MatchView: View {
    let person: Person
    var onChat: () -> Void
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss

    @State private var appeared = false

    var body: some View {
        ZStack {
            LinearGradient(colors: [Theme.Color.accent.opacity(0.35), Theme.Color.background],
                           startPoint: .top, endPoint: .center)
                .ignoresSafeArea()

            VStack(spacing: Theme.Spacing.lg) {
                Spacer()

                Text("Это взаимно!")
                    .font(.system(size: 40, weight: .heavy, design: .rounded))
                    .foregroundStyle(.white)
                    .scaleEffect(appeared ? 1 : 0.6)
                    .opacity(appeared ? 1 : 0)

                Text("Вы понравились друг другу. Напишите первым — разговор начнётся сразу.")
                    .font(Theme.Font.body)
                    .foregroundStyle(.white.opacity(0.85))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, Theme.Spacing.xl)

                HStack(spacing: -20) {
                    avatar(photoID: session.profile?.photoIDs.first, name: session.profile?.displayName ?? "Вы")
                    avatar(photoID: person.mainPhotoID, name: person.displayName)
                }
                .scaleEffect(appeared ? 1 : 0.8)
                .opacity(appeared ? 1 : 0)

                Spacer()

                VStack(spacing: Theme.Spacing.sm) {
                    Button {
                        session.showToast("Напишите \(person.displayName) первым")
                        onChat()
                        dismiss()
                    } label: {
                        Label("Написать сообщение", systemImage: "bubble.left.fill")
                    }
                    .buttonStyle(PrimaryButtonStyle())

                    Button("Продолжить знакомиться") {
                        onChat()
                        dismiss()
                    }
                    .font(Theme.Font.bodyStrong)
                    .foregroundStyle(.white.opacity(0.8))
                }
                .padding(.horizontal, Theme.Spacing.lg)
                .padding(.bottom, Theme.Spacing.xl)
            }
        }
        .onAppear {
            withAnimation(.spring(response: 0.5, dampingFraction: 0.65)) { appeared = true }
        }
    }

    private func avatar(photoID: String?, name: String) -> some View {
        AvatarView(photoID: photoID, name: name, size: 120)
            .overlay(Circle().stroke(Theme.Color.accent, lineWidth: 3))
            .shadow(color: Theme.Color.accent.opacity(0.4), radius: 20)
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
