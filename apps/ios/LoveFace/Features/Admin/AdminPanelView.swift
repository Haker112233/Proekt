import SwiftUI
import Security

/// Админ-панель владельца приложения. Открывается долгим нажатием на «О приложении»
/// в настройках (5 тапов) и вводом PIN-кода.
///
/// Здесь настраивается всё, что потом переедет на сервер:
/// — адрес API;
/// — SMS-шлюз (SMS.RU / Twilio) и ключ;
/// — демо-анкеты (чтобы лента не пустовала до подключения сервера);
/// — поддержка, минимальный возраст, сброс данных.
struct AdminPanelView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(Session.self) private var session

    @State private var unlocked = false
    @State private var pin = ""
    @State private var pinError: String?

    var body: some View {
        NavigationStack {
            Group {
                if unlocked {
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

    private var unlockScreen: some View {
        VStack(spacing: Theme.Spacing.md) {
            Image(systemName: "lock.shield.fill")
                .font(.system(size: 44))
                .foregroundStyle(Theme.Color.accentSoft)
            Text("Доступ владельца")
                .font(Theme.Font.title2)
            Text("Введите PIN-код. По умолчанию — 2468, его можно сменить внутри.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
                .multilineTextAlignment(.center)

            SecureField("PIN", text: $pin)
                .keyboardType(.numberPad)
                .multilineTextAlignment(.center)
                .font(Theme.Font.title2)
                .padding()
                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                .frame(maxWidth: 200)

            if let pinError {
                Text(pinError).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
            }

            Button("Войти") {
                if pin == AdminSettings.adminPIN {
                    unlocked = true
                    pinError = nil
                } else {
                    pinError = "Неверный PIN"
                    pin = ""
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .frame(maxWidth: 200)
        }
        .padding(Theme.Spacing.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.Color.background.ignoresSafeArea())
    }
}

// MARK: - Настройки владельца

struct AdminSettingsView: View {
    @Environment(Session.self) private var session

    @State private var apiURL = AdminSettings.apiBaseURL
    @State private var provider = SMSService.config().provider
    @State private var smsToken = SecureStore.get(SecureStore.smsToken) ?? ""
    @State private var smsFrom = SecureStore.get(SecureStore.smsFrom) ?? ""
    @State private var samples = AdminSettings.samplesEnabled
    @State private var support = AdminSettings.supportContact
    @State private var newPIN = ""
    @State private var status: String?
    @State private var showResetConfirm = false

    var body: some View {
        Form {
            Section {
                TextField("https://api.loveface.ru", text: $apiURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Text("Пока сервер не подключён, приложение работает самостоятельное: анкеты, симпатии и переписка хранятся на устройстве. Когда появится сервер — впишите адрес, и данные начнут синхронизироваться.")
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

                if provider == .smsru || provider == .twilio || provider == .automatic {
                    SecureField(provider == .twilio ? "AccountSID:AuthToken" : "api_id", text: $smsToken)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField(provider == .twilio ? "+12025550123" : "Отправитель (необязательно)", text: $smsFrom)
                }

                Text("Без настроенного шлюза код подтверждения показывается на экране — приложение остаётся рабочим, но для публикации в магазине нужен реальный SMS-провайдер.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            } header: {
                Text("SMS-код подтверждения")
            }

            Section {
                Toggle("Показывать анкеты для демонстрации", isOn: $samples)
                Text("Выключите перед публикацией: люди должны видеть только реальные анкеты.")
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
                Text("Поддержка")
            }

            Section {
                SecureField("Новый PIN (4–8 цифр)", text: $newPIN)
                    .keyboardType(.numberPad)
                Button("Сменить PIN") {
                    let trimmed = newPIN.trimmingCharacters(in: .whitespaces)
                    if trimmed.count >= 4 && trimmed.allSatisfy(\.isNumber) {
                        AdminSettings.adminPIN = trimmed
                        newPIN = ""
                        status = "PIN обновлён"
                    } else {
                        status = "PIN: 4–8 цифр"
                    }
                }
                .disabled(newPIN.count < 4)
            } header: {
                Text("Безопасность")
            }

            Section {
                NavigationLink {
                    AdminDiagnosticsView()
                } label: {
                    Label("Диагностика", systemImage: "stethoscope")
                }
            } header: {
                Text("Проверка")
            }

            Section {
                Button("Сохранить настройки") { save() }
                    .fontWeight(.semibold)
                Button("Проверить SMS-шлюз") { Task { await testSMS() } }
                if let status {
                    Text(status).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                }
                Button("Сбросить данные приложения", role: .destructive) { showResetConfirm = true }
            } footer: {
                Text("Адрес сервера, ключи и PIN хранятся в Keychain устройства. После подключения сервера эти настройки переедут в админ-панель на сервере.")
                    .font(Theme.Font.caption2)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.Color.background.ignoresSafeArea())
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
        if samples {
            LocalStore.shared.seedCatalogIfNeeded(includeSamples: true)
        }
        status = "Сохранено. \(AdminSettings.smsSummary)"
    }

    private func testSMS() async {
        guard !smsToken.isEmpty else {
            status = "Сначала укажите ключ провайдера"
            return
        }
        SecureStore.set(provider.rawValue, for: SecureStore.smsProvider)
        SecureStore.set(smsToken, for: SecureStore.smsToken)
        SecureStore.set(smsFrom, for: SecureStore.smsFrom)
        status = "Отправляю тестовое SMS…"
        let error = await SMSService.send(code: "123456", to: SecureStore.get(SecureStore.verifiedPhone) ?? "+79990000000")
        status = error == nil ? "Тестовое SMS отправлено" : "Ошибка: \(error ?? "")"
    }
}

/// Диагностика — отвечает на вопрос «почему не пускает».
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
                    HStack {
                        Button("Запросить код") {
                            Task {
                                do {
                                    try await AuthService.shared.requestCode(phone: phone)
                                    add("Код запрошен для \(AuthService.shared.pending?.phone ?? phone)")
                                    if let fallback = AuthService.shared.fallbackCode {
                                        add("SMS не отправлена → код на экране: \(fallback)")
                                    } else {
                                        add("SMS отправлена через \(SMSService.config().provider.title)")
                                    }
                                } catch {
                                    add("Ошибка: \((error as? LocalizedError)?.errorDescription ?? "неизвестно")")
                                }
                            }
                        }
                        Spacer()
                        Button("Подтвердить") {
                            Task {
                                do {
                                    try AuthService.shared.verify(code)
                                    add("Вход подтверждён. Телефон в сессии: \(AuthService.shared.verifiedPhone ?? "-")")
                                } catch {
                                    add("Ошибка кода: \((error as? LocalizedError)?.errorDescription ?? "неизвестно")")
                                }
                            }
                        }
                        .disabled(code.isEmpty)
                    }
                    .buttonStyle(SecondaryButtonStyle())

                    TextField("Код из SMS (или с экрана)", text: $code)
                        .keyboardType(.numberPad)
                        .padding(Theme.Spacing.md)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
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

                Text("Пришлите этот журнал, если что-то не работает — по нему видно, где именно останавливается вход.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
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
            row("Каналы SMS", AdminSettings.smsSummary)
            row("Keychain", SecureStore.keychainStatus == errSecSuccess ? "работает" : "код \(SecureStore.keychainStatus)")
            row("Сессия в памяти", AuthService.shared.isPhoneVerified
                ? "номер подтверждён: \(AuthService.shared.verifiedPhone ?? "")"
                : "не подтверждалась")
            row("Анкета", LocalStore.shared.profile == nil ? "не заполнена" : "есть")
            row("Анкеты в каталоге", "\(LocalStore.shared.catalog.count)")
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

    private func add(_ line: String) {
        log.insert("\(Date().formatted(date: .omitted, time: .standard))  \(line)", at: 0)
    }
}
