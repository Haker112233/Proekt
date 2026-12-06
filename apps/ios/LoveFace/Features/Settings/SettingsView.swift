import SwiftUI

/// Настройки: аккаунт, приватность, уведомления, документы, удаление аккаунта.
/// Скрытый вход в админ-панель — долгое нажатие на «О приложении».
struct SettingsView: View {
    @Environment(Session.self) private var session
    @Bindable private var liveStore = LocalStore.shared

    @State private var showRules = false
    @State private var showDeleteConfirm = false
    @State private var showLogoutConfirm = false
    @State private var showAdmin = false
    @State private var notificationsOn = true
    @State private var showOnMap = true

    var body: some View {
        NavigationStack {
            List {
                accountSection
                privacySection
                notificationsSection
                documentsSection
                if isOwner { ownerSection }
                dangerSection
                versionFooter
            }
            .scrollContentBackground(.hidden)
            .background(Theme.Color.background.ignoresSafeArea())
            .simultaneousGesture(DragGesture(minimumDistance: 12).onEnded { _ in
                UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            })
            .listRowBackground(Theme.Color.surface)
            .navigationTitle("Настройки")
            .sheet(isPresented: $showRules) { RulesSheet() }
            .sheet(isPresented: $showAdmin) { AdminPanelView() }
            .confirmationDialog("Выйти из аккаунта?", isPresented: $showLogoutConfirm, titleVisibility: .visible) {
                Button("Выйти", role: .destructive) { session.logout() }
                Button("Отмена", role: .cancel) {}
            } message: {
                Text("Чтобы войти снова, понадобится код из SMS.")
            }
            .alert("Удалить аккаунт?", isPresented: $showDeleteConfirm) {
                Button("Удалить навсегда", role: .destructive) { session.deleteAccount() }
                Button("Отмена", role: .cancel) {}
            } message: {
                Text("Анкета, фотографии, симпатии и переписка будут удалены без возможности восстановления. Это действие необратимо.")
            }
        }
    }

    // MARK: Секции

    private var accountSection: some View {
        Section("Аккаунт") {
            HStack(spacing: Theme.Spacing.sm) {
                AvatarView(photoID: session.profile?.photoIDs.first,
                           name: session.profile?.displayName ?? "?", size: 48)
                VStack(alignment: .leading, spacing: 2) {
                    Text(session.profile?.displayName ?? "Профиль не заполнен")
                        .font(Theme.Font.bodyStrong)
                    Text(phoneMasked)
                        .font(Theme.Font.caption)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                Spacer()
                Image(systemName: "checkmark.seal.fill")
                    .foregroundStyle(Theme.Color.success)
            }
            .padding(.vertical, 4)

            NavigationLink {
                ProfileView()
            } label: {
                Label("Редактировать анкету", systemImage: "person.crop.circle")
            }

            Button {
                showLogoutConfirm = true
            } label: {
                Label("Выйти", systemImage: "rectangle.portrait.and.arrow.right")
            }

            // Аккаунтов на телефоне может быть сколько угодно — главное SMS.
            AccountsButton()
        }
    }

    private var privacySection: some View {
        Section("Приватность") {
            Toggle(isOn: $showOnMap) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Показывать город")
                    Text("Другие видят город и примерное расстояние")
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
            }
            Toggle(isOn: Binding(
                get: { session.profile?.isHidden ?? false },
                set: { value in session.updateProfile { $0.isHidden = value } }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Скрыть анкету")
                    Text("Вас не будут показывать в ленте")
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
            }
            NavigationLink {
                BlockedListView()
            } label: {
                Label("Заблокированные", systemImage: "hand.raised")
            }
        }
    }

    private var notificationsSection: some View {
        Section("Уведомления") {
            Toggle(isOn: $notificationsOn) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Новые симпатии и сообщения")
                    Text("Push-уведомления включатся после подключения сервера")
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
            }
        }
    }

    private var documentsSection: some View {
        Section("Документы") {
            Button { showRules = true } label: {
                Label("Правила и конфиденциальность", systemImage: "doc.text")
            }
            Button { showRules = true } label: {
                Label("Лицензия App Store", systemImage: "app.badge")
            }
            NavigationLink {
                AboutView()
            } label: {
                HStack {
                    Label("О приложении", systemImage: "info.circle")
                    Spacer()
                    Text(AppInfo.version).foregroundStyle(Theme.Color.textSecondary)
                }
            }
            NavigationLink {
                OwnerPageView()
            } label: {
                Label("Страница создателя", systemImage: "person.2.fill")
            }
        }
    }

    private var isOwner: Bool {
        AdminSettings.isOwner(SecureStore.get(SecureStore.verifiedPhone) ?? "")
    }

    /// Виден только владельцу приложения.
    private var ownerSection: some View {
        Section {
            Button { showAdmin = true } label: {
                HStack {
                    Label("Админ-панель", systemImage: "crown.fill")
                        .foregroundStyle(Theme.Color.accent)
                    Spacer()
                    if LocalStore.shared.newReportCount > 0 {
                        Text("\(LocalStore.shared.newReportCount) жалоб")
                            .font(Theme.Font.caption2)
                            .foregroundStyle(.white)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(Theme.Color.danger))
                    }
                    Text("владелец").font(Theme.Font.caption2).foregroundStyle(Theme.Color.accentSoft)
                }
            }
            Text("ID разработчика: \(AdminSettings.ownerDeveloperID). Жалобы, сервер, SMS-шлюз, контент и пароль — внутри.")
                .font(Theme.Font.caption2)
                .foregroundStyle(Theme.Color.textSecondary)
        } header: {
            Text("Для разработчика")
        }
    }

    private var dangerSection: some View {
        Section {
            Button(role: .destructive) {
                showDeleteConfirm = true
            } label: {
                Label("Удалить аккаунт", systemImage: "trash")
                    .foregroundStyle(Theme.Color.danger)
            }
        } footer: {
            Text("Удаление аккаунта необратимо: анкета, фото, симпатии и переписка стираются с устройства.")
                .font(Theme.Font.caption2)
        }
    }

    private var versionFooter: some View {
        Section {
            EmptyView()
        } footer: {
            VStack(spacing: 4) {
                Text("LoveFace \(AppInfo.version) (\(AppInfo.build))")
                Text(AppInfo.copyright)
            }
            .font(Theme.Font.caption2)
            .foregroundStyle(Theme.Color.textSecondary)
            .frame(maxWidth: .infinity)
            .padding(.top, Theme.Spacing.sm)
        }
    }

    private var phoneMasked: String {
        guard let phone = SecureStore.get(SecureStore.verifiedPhone) else { return "Телефон не подтверждён" }
        let digits = phone.filter(\.isNumber)
        guard digits.count >= 4 else { return phone }
        return "+\(digits.prefix(1)) ••• •••-\(digits.suffix(2))-\(digits.suffix(4).prefix(2))"
    }
}

/// Заблокированные пользователи.
struct BlockedListView: View {
    var body: some View {
        EmptyStateView(
            symbol: "hand.raised",
            title: "Заблокированных нет",
            message: "Заблокировать можно из чата или анкеты — человек исчезнет из ленты и не сможет писать."
        )
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle("Заблокированные")
    }
}

enum AppInfo {
    static var version: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
    }
    static var build: String {
        Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
    }
    static let copyright = "© 2026 LoveFace. Все права защищены."
}
