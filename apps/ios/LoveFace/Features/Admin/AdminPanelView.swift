import SwiftUI
import Security

/// Вход в админ-панель. Доступен только владельцу:
/// номер совпадает с номером в сессии, и введён полный пароль.
struct AdminPanelView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(Session.self) private var session

    @State private var password = ""
    @State private var error: String?
    @State private var unlocked = false

    private var ownerPhone: String { SecureStore.get(SecureStore.verifiedPhone) ?? "" }

    private var isOwner: Bool { AdminSettings.isOwner(ownerPhone) }

    var body: some View {
        NavigationStack {
            Group {
                if !isOwner {
                    notOwner
                } else if unlocked {
                    AdminSettingsView()
                } else {
                    unlockScreen
                }
            }
            .navigationTitle("Админ-панель")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Закрыть") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    // MARK: Не владелец

    private var notOwner: some View {
        EmptyStateView(
            symbol: "lock.fill",
            title: "Доступ закрыт",
            message: "Админ-панель доступна только владельцу приложения."
        )
        .background(Theme.Color.background.ignoresSafeArea())
    }

    // MARK: Вход

    private var unlockScreen: some View {
        ScrollView {
            VStack(spacing: Theme.Spacing.md) {
                Image(systemName: "crown.fill")
                    .font(.system(size: 40))
                    .foregroundStyle(Theme.Color.accentSoft)
                    .padding(.top, Theme.Spacing.xl)

                Text("Владелец LoveFace")
                    .font(Theme.Font.title2)
                    .foregroundStyle(Theme.Color.textPrimary)
                Text("Номер подтверждён: \(PhoneValidator.formatted(ownerPhone))")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
                    .multilineTextAlignment(.center)

                LabeledField(
                    title: "Пароль",
                    placeholder: "Пароль",
                    text: $password,
                    secure: true,
                    errorText: error
                )

                Button("Войти") { unlock() }
                    .buttonStyle(PrimaryButtonStyle(isLoading: false, enabled: password.count >= 4))
                    .disabled(password.count < 4)
            }
            .padding(Theme.Spacing.lg)
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .onAppear { AdminSettings.ensureDefaultPassword() }
    }

    private func unlock() {
        if AdminSettings.checkAdminPassword(password) {
            unlocked = true
            error = nil
        } else {
            error = "Неверный пароль"
            password = ""
        }
    }
}

// MARK: - Настройки владельца

struct AdminSettingsView: View {
    @Environment(Session.self) private var session
    @Bindable private var liveStore = LocalStore.shared

    @State private var apiURL = AdminSettings.apiBaseURL
    @State private var provider = SMSService.config().provider
    @State private var smsToken = SecureStore.get(SecureStore.smsToken) ?? ""
    @State private var smsFrom = SecureStore.get(SecureStore.smsFrom) ?? ""
    @State private var samples = AdminSettings.samplesEnabled
    @State private var support = AdminSettings.supportContact
    @State private var radius = AdminSettings.defaultRadiusKm
    @State private var newPassword = ""
    @State private var status: String?
    @State private var showResetConfirm = false

    var body: some View {
        Form {
            Section {
                NavigationLink {
                    ReportsAdminView()
                } label: {
                    HStack {
                        Label("Жалобы", systemImage: "exclamationmark.bubble.fill")
                            .foregroundStyle(Theme.Color.accent)
                        Spacer()
                        if LocalStore.shared.newReportCount > 0 {
                            Text("\(LocalStore.shared.newReportCount)")
                                .font(Theme.Font.captionBold)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(Capsule().fill(Theme.Color.danger))
                        }
                    }
                }
            } header: {
                Text("Модерация")
            } footer: {
                Text("Жалобы от пользователей на анкеты и переписку. Разбор — вручную или с помощником-нейросетью.")
                    .font(Theme.Font.caption2)
            }

            Section {
                HStack {
                    Image(systemName: "crown.fill").foregroundStyle(Theme.Color.accent)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Вы — владелец приложения").font(Theme.Font.bodyStrong)
                        Text("ID разработчика \(AdminSettings.ownerDeveloperID) · \(PhoneValidator.formatted(AdminSettings.ownerPhone))")
                            .font(Theme.Font.caption2)
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                }
            } header: {
                Text("Роль")
            }

            Section {
                TextField("https://api.loveface.ru", text: $apiURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Text("Пока адрес пуст, приложение работает само: анкеты, симпатии и переписка хранятся на устройстве. Когда купите сервер — впишите адрес, и данные начнут синхронизироваться.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            } header: {
                Text("Сервер")
            }

            Section {
                Picker("Провайдер", selection: $provider) {
                    ForEach(SMSProvider.allCases) { item in
                        Text(item.title).tag(item)
                    }
                }
                Text(provider.hint)
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)

                if provider != .none {
                    SecureField(provider == .twilio ? "AccountSID:AuthToken" : "api_id", text: $smsToken)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField(provider == .twilio ? "+12025550123" : "Отправитель (необязательно)", text: $smsFrom)
                }

                Button("Отправить тестовое SMS") { Task { await testSMS() } }
                .disabled(smsToken.isEmpty)
            } header: {
                Text("SMS-код для регистрации")
            }

            Section {
                Toggle("Показывать анкеты для демонстрации", isOn: $samples)
                Stepper("Радиус по умолчанию: \(radius) км", value: $radius, in: 1...10_000)
                Text("Демо-анкеты нужны, чтобы лента не была пустой до подключения сервера. Перед публикацией выключите.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            } header: {
                Text("Контент")
            }

            Section {
                TextField("support@loveface.app", text: $support)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
            } header: {
                Text("Поддержка и документы")
            }

            Section {
                SecureField("Новый пароль", text: $newPassword)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Сменить пароль") { changePassword() }
                    .disabled(newPassword.isEmpty)
                Text("Любые символы: буквы, цифры, знаки. Хранится хешем на устройстве.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            } header: {
                Text("Пароль администратора")
            }

            Section {
                NavigationLink {
                    AdminDiagnosticsView()
                } label: {
                    Label("Диагностика", systemImage: "stethoscope")
                }
            }

            Section {
                Button("Сохранить настройки") { save() }
                    .fontWeight(.semibold)
                if let status {
                    Text(status).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                }
                Button("Сбросить данные приложения", role: .destructive) { showResetConfirm = true }
            } footer: {
                Text("Адрес сервера, ключи и пароль хранятся в Keychain на устройстве владельца.")
                    .font(Theme.Font.caption2)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.Color.background.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
        .confirmationDialog("Сбросить все данные?", isPresented: $showResetConfirm, titleVisibility: .visible) {
            Button("Сбросить", role: .destructive) {
                LocalStore.shared.clearCatalog()
                session.deleteAccount()
                status = "Данные сброшены"
            }
            Button("Отмена", role: .cancel) {}
        }
    }

    private func save() {
        AdminSettings.apiBaseURL = apiURL.trimmingCharacters(in: .whitespacesAndNewlines)
        SecureStore.set(provider.rawValue, for: SecureStore.smsProvider)
        SecureStore.set(smsToken, for: SecureStore.smsToken)
        SecureStore.set(smsFrom, for: SecureStore.smsFrom)
        AdminSettings.samplesEnabled = samples
        AdminSettings.supportContact = support.trimmingCharacters(in: .whitespacesAndNewlines)
        AdminSettings.defaultRadiusKm = radius
        if samples { LocalStore.shared.seedCatalogIfNeeded(includeSamples: true) }
        status = "Сохранено · SMS: \(AdminSettings.smsSummary)"
    }

    private func changePassword() {
        if let problem = AdminPassword.validate(newPassword) {
            status = problem
            return
        }
        AdminSettings.setAdminPassword(newPassword)
        newPassword = ""
        status = "Пароль обновлён"
    }

    private func testSMS() async {
        SecureStore.set(provider.rawValue, for: SecureStore.smsProvider)
        SecureStore.set(smsToken, for: SecureStore.smsToken)
        SecureStore.set(smsFrom, for: SecureStore.smsFrom)
        status = "Отправляю тестовое SMS…"
        let error = await SMSService.send(code: "123456", to: AdminSettings.ownerPhone)
        status = error == nil ? "Тестовое SMS отправлено" : "Ошибка: \(error ?? "")"
    }
}

// MARK: - Диагностика

/// Отвечает на вопрос «почему не пускает»: канал SMS, Keychain, сессия.
struct AdminDiagnosticsView: View {
    @State private var phone = ""
    @State private var code = ""
    @State private var log: [String] = []

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                statusCard

                VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                    SectionTitle(text: "Проверка входа")
                    TextField("+7 999 123-45-67", text: $phone)
                        .keyboardType(.phonePad)
                        .padding(Theme.Spacing.md)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                    TextField("Код из SMS (или с экрана)", text: $code)
                        .keyboardType(.numberPad)
                        .padding(Theme.Spacing.md)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                    HStack(spacing: Theme.Spacing.sm) {
                        Button("Запросить код") { Task { await request() } }
                            .buttonStyle(SecondaryButtonStyle())
                        Button("Подтвердить") { verify() }
                            .buttonStyle(SecondaryButtonStyle())
                            .disabled(code.isEmpty)
                    }
                }
                .cardStyle()

                if !log.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        SectionTitle(text: "Журнал")
                        ForEach(Array(log.enumerated()), id: \.offset) { _, line in
                            Text(line).font(.system(size: 12, design: .monospaced))
                        }
                        Button("Копировать журнал") {
                            UIPasteboard.general.string = log.joined(separator: "\n")
                        }
                        .font(Theme.Font.captionBold)
                    }
                    .cardStyle()
                }
            }
            .padding(Theme.Spacing.md)
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle("Диагностика")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var statusCard: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            SectionTitle(text: "Состояние")
            row("Канал SMS", AdminSettings.smsSummary)
            row("Keychain", SecureStore.keychainStatus == errSecSuccess ? "работает" : "код \(SecureStore.keychainStatus)")
            row("Сессия", AuthService.shared.isPhoneVerified ? "подтверждена" : "нет")
            row("Владелец", AdminSettings.isOwner(SecureStore.get(SecureStore.verifiedPhone) ?? "") ? "да" : "нет")
            row("Анкета", LocalStore.shared.profile == nil ? "не заполнена" : "есть")
            row("Каталог", "\(LocalStore.shared.catalog.count) анкет")
            row("Версия", "\(AppInfo.version) (\(AppInfo.build))")
            row("Сервер", AdminSettings.apiBaseURL.isEmpty ? "не подключён" : AdminSettings.apiBaseURL)
        }
        .cardStyle()
    }

    private func row(_ title: String, _ value: String) -> some View {
        HStack(alignment: .top) {
            Text(title).foregroundStyle(Theme.Color.textSecondary)
            Spacer()
            Text(value).foregroundStyle(Theme.Color.textPrimary).multilineTextAlignment(.trailing)
        }
        .font(Theme.Font.caption)
    }

    private func request() async {
        do {
            try await AuthService.shared.requestCode(phone: phone)
            add("Код запрошен: \(AuthService.shared.pending?.phone ?? PhoneValidator.normalize(phone))")
            if let fallback = AuthService.shared.fallbackCode {
                add("SMS не отправлена → код на экране: \(fallback)")
            } else {
                add("SMS отправлена через \(SMSService.config().provider.title)")
            }
        } catch {
            add("Ошибка: \((error as? LocalizedError)?.errorDescription ?? "неизвестно")")
        }
    }

    private func verify() {
        do {
            try AuthService.shared.verify(code)
            add("Вход подтверждён: \(AuthService.shared.verifiedPhone ?? "-")")
        } catch {
            add("Ошибка кода: \((error as? LocalizedError)?.errorDescription ?? "неизвестно")")
        }
    }

    private func add(_ line: String) {
        log.insert("\(Date().formatted(date: .omitted, time: .standard))  \(line)", at: 0)
    }
}
