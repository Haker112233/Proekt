import SwiftUI

/// «О приложении» — страница для пользователей. Ничего административного.
struct AboutView: View {
    @Environment(Session.self) private var session
    @State private var showRules = false

    private var profile: UserProfile? { LocalStore.shared.profile }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                hero
                manifesto
                ownerCard
                links
                footer
            }
            .padding(Theme.Spacing.md)
            .padding(.bottom, Theme.Spacing.xl)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle("О приложении")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showRules) { RulesSheet() }
    }

    // MARK: Заголовок

    private var hero: some View {
        VStack(spacing: Theme.Spacing.sm) {
            ZStack {
                RoundedRectangle(cornerRadius: 26, style: .continuous)
                    .fill(Theme.Color.accentGradient)
                    .frame(width: 84, height: 84)
                Image(systemName: "heart.fill")
                    .font(.system(size: 38, weight: .bold))
                    .foregroundStyle(.white)
            }
            Text("LoveFace")
                .font(Theme.Font.largeTitle)
                .foregroundStyle(Theme.Color.textPrimary)
            Text("Версия \(AppInfo.version) (\(AppInfo.build))")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, Theme.Spacing.md)
    }

    // MARK: Манифест

    private var manifesto: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            Text("Приложение создано для вас")
                .font(Theme.Font.title2)
                .foregroundStyle(Theme.Color.textPrimary)
            Text("""
            LoveFace — это знакомства без подписок, платных лайков и рекламы. \
            Здесь не продают симпатии: все основные функции бесплатны и такими останутся.

            Мы верим, что знакомство — это про людей, а не про монетизацию. Поэтому нет \
            «премиума», который прячет лайки, и нет ботов, которые пишут вместо людей.
            """)
            .font(Theme.Font.body)
            .foregroundStyle(Theme.Color.textSecondary)
            .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: Theme.Spacing.xs) {
                featureChip("Бесплатно", "heart.fill")
                featureChip("Без рекламы", "hand.raised.fill")
                featureChip("18+", "person.fill.checkmark")
            }
        }
        .cardStyle()
    }

    private func featureChip(_ title: String, _ symbol: String) -> some View {
        HStack(spacing: 4) {
            Image(systemName: symbol).font(.system(size: 11, weight: .bold))
            Text(title).font(Theme.Font.caption2)
        }
        .foregroundStyle(Theme.Color.textPrimary)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Capsule().fill(Theme.Color.surfaceElevated))
    }

    // MARK: Страница создателя

    private var ownerCard: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            HStack(spacing: Theme.Spacing.sm) {
                AvatarView(photoID: profile?.photoIDs.first,
                           name: profile?.displayName ?? "LoveFace", size: 52)
                    .overlay(Circle().stroke(Theme.Color.accent, lineWidth: 2))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Создатель приложения")
                        .font(Theme.Font.captionBold)
                        .foregroundStyle(Theme.Color.textSecondary)
                    Text("Личная страница с постами")
                        .font(Theme.Font.headline)
                        .foregroundStyle(Theme.Color.textPrimary)
                }
            }

            Text("Официальная страница создателя — единственный контакт приложения. Другие пользователи свой контакт сюда не подставляют.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)

            HStack(spacing: Theme.Spacing.xs) {
                Text(profileLink)
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textPrimary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .padding(.horizontal, Theme.Spacing.sm)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: Theme.Radius.sm).fill(Theme.Color.surfaceElevated))

                Button {
                    UIPasteboard.general.string = profileLink
                    session.showToast("Ссылка скопирована")
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.accent)
                        .frame(width: 40, height: 40)
                        .background(Circle().fill(Theme.Color.surfaceElevated))
                }
                .accessibilityLabel("Скопировать ссылку")

                ShareLink(item: profileLink) {
                    Image(systemName: "square.and.arrow.up")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.accent)
                        .frame(width: 40, height: 40)
                        .background(Circle().fill(Theme.Color.surfaceElevated))
                }
                .accessibilityLabel("Поделиться ссылкой")
            }

            NavigationLink {
                OwnerPageView()
            } label: {
                Label("Открыть страницу создателя", systemImage: "person.2.fill")
            }
            .buttonStyle(CompactPrimaryButtonStyle())
        }
        .cardStyle()
    }

    /// Только официальная страница: контакт владельца (+79834514458),
    /// а не анкета каждого пользователя.
    private var profileLink: String {
        isOfficialAccount && !(profile?.username.isEmpty ?? true)
            ? LocalStore.shared.profileLink(for: profile)
            : AdminSettings.officialPage
    }

    private var isOfficialAccount: Bool {
        AdminSettings.isOwner(profile?.phone ?? "")
    }

    // MARK: Ссылки

    private var links: some View {
        VStack(spacing: 0) {
            linkRow("Правила и конфиденциальность", "doc.text") { showRules = true }
            Divider().opacity(0.3)
            NavigationLink {
                OwnerPageView()
            } label: {
                HStack {
                    Label("Официальная страница создателя", systemImage: "person.crop.circle.badge.checkmark")
                        .foregroundStyle(Theme.Color.textPrimary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                .font(Theme.Font.body)
                .padding(Theme.Spacing.md)
            }
            Divider().opacity(0.3)
            ShareLink(item: "LoveFace — знакомства бесплатно, без рекламы и подписок.") {
                HStack {
                    Label("Рассказать друзьям", systemImage: "square.and.arrow.up")
                        .foregroundStyle(Theme.Color.textPrimary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                .font(Theme.Font.body)
                .padding(Theme.Spacing.md)
            }
        }
        .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surface))
    }

    private func linkRow(_ title: String, _ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Label(title, systemImage: symbol)
                    .foregroundStyle(Theme.Color.textPrimary)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            .font(Theme.Font.body)
            .padding(Theme.Spacing.md)
        }
        .buttonStyle(.plain)
    }

    private var footer: some View {
        VStack(spacing: 4) {
            Text(AppInfo.copyright)
            Text("Сделано с любовью к людям, а не к метрикам.")
        }
        .font(Theme.Font.caption2)
        .foregroundStyle(Theme.Color.textSecondary)
        .frame(maxWidth: .infinity)
        .padding(.top, Theme.Spacing.sm)
    }
}
