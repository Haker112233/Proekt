import SwiftUI

/// Настройки: уведомления (типы, DND, mute по человеку — через чат), безопасность/выход,
/// правила, политика, о приложении. Статус realtime показывается честно.
struct SettingsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var realtime: RealtimeClient
    @StateObject private var model = SettingsViewModel()

    var body: some View {
        NavigationStack {
            List {
                Section("Уведомления") {
                    Toggle("Новые лайки", isOn: $model.newLike)
                    Toggle("Взаимные симпатии", isOn: $model.match)
                    Toggle("Сообщения", isOn: $model.newMessage)
                    Toggle(isOn: $model.dnd) {
                        VStack(alignment: .leading) {
                            Text("Не беспокоить")
                            Text("События безопасности приходят всегда").font(.caption).foregroundStyle(Theme.Color.textSecondary)
                        }
                    }
                    if model.dnd {
                        HStack {
                            Text("С")
                            Spacer()
                            TextField("22:00", text: $model.dndStart).keyboardType(.numbersAndPunctuation).multilineTextAlignment(.trailing)
                            Text("до")
                            TextField("08:00", text: $model.dndEnd).keyboardType(.numbersAndPunctuation).multilineTextAlignment(.trailing)
                        }
                    }
                    Button("Сохранить настройки") { Task { await model.saveNotifications() } }
                        .foregroundStyle(Theme.Color.accent)
                }
                .listRowBackground(Theme.Color.surface)

                Section("Соединение") {
                    HStack {
                        Text("Realtime")
                        Spacer()
                        Text(stateText).foregroundStyle(stateColor)
                    }
                    if case .failed(let reason) = realtime.state {
                        Text(reason).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                    }
                }
                .listRowBackground(Theme.Color.surface)

                Section("Приватность") {
                    NavigationLink("Приватность и мои данные") { PrivacySettingsView() }
                }
                .listRowBackground(Theme.Color.surface)

                Section("Документы") {
                    NavigationLink("Правила") { LegalTextView(title: "Правила", text: LegalTexts.rules) }
                    NavigationLink("Политика конфиденциальности") { LegalTextView(title: "Политика", text: LegalTexts.privacy) }
                    NavigationLink("О приложении") { AboutView() }
                }
                .listRowBackground(Theme.Color.surface)

                Section("Аккаунт") {
                    Button(role: .destructive) { session.logout() } label: { Text("Выйти") }
                    NavigationLink {
                        AccountDeletionView().environmentObject(session)
                    } label: {
                        Text("Удалить аккаунт").foregroundStyle(Theme.Color.danger)
                    }
                }
                .listRowBackground(Theme.Color.surface)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Настройки")
            .task { await model.load() }
        }
    }

    private var stateText: String {
        switch realtime.state {
        case .connected: return "онлайн"
        case .connecting: return "подключение…"
        case .disconnected: return "офлайн"
        case .failed: return "не подключён"
        }
    }

    private var stateColor: Color {
        switch realtime.state {
        case .connected: return Theme.Color.success
        case .connecting, .disconnected: return Theme.Color.warning
        case .failed: return Theme.Color.textSecondary
        }
    }
}

struct LegalTextView: View {
    let title: String
    let text: String
    var body: some View {
        ScrollView {
            Text(text).font(Theme.Font.body).foregroundStyle(Theme.Color.textPrimary).padding(Theme.Spacing.lg)
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle(title)
    }
}

struct AboutView: View {
    var body: some View {
        VStack(spacing: Theme.Spacing.sm) {
            Text("LoveFace").font(Theme.Font.largeTitle)
            Text("Версия \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0")")
                .foregroundStyle(Theme.Color.textSecondary)
            Text("Бесплатно. Без подписок, рекламы и платных лайков.")
                .font(Theme.Font.body).foregroundStyle(Theme.Color.textSecondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.Color.background.ignoresSafeArea())
    }
}

enum LegalTexts {
    static let rules = """
    LoveFace — приложение знакомств для совершеннолетних (18+).

    1. Запрещены оскорбления, угрозы, травля, спам и мошенничество.
    2. Запрещены материалы с участием несовершеннолетних и любые противоправные материалы.
    3. Запрещена выдача себя за другого человека.
    4. Жалобы рассматриваются модерацией; решения можно обжаловать апелляцией.
    5. Все основные функции бесплатны.

    Нарушения приводят к предупреждению, временному ограничению или блокировке.
    """
    static let privacy = """
    Мы собираем минимально необходимое: аккаунт, профиль, фото, город, доставку сообщений и защиту от злоупотреблений.

    Точные координаты не показываются другим пользователям — только город и приблизительное расстояние.
    Телефон и e-mail не видны другим людям. Push не содержит текста переписки.
    Вы можете очистить историю просмотров, скрыть/удалить фото и удалить аккаунт.

    Вопросы по данным — через поддержку. Документ черновой до юридического заключения.
    """
}

@MainActor
final class SettingsViewModel: ObservableObject {
    @Published var newLike = true
    @Published var match = true
    @Published var newMessage = true
    @Published var dnd = false
    @Published var dndStart = "22:00"
    @Published var dndEnd = "08:00"

    private struct Prefs: Decodable {
        let newLikeEnabled: Bool
        let matchEnabled: Bool
        let newMessageEnabled: Bool
        let doNotDisturbEnabled: Bool
        let doNotDisturbStart: String?
        let doNotDisturbEnd: String?
    }

    private struct UpdatePrefs: Encodable {
        let newLikeEnabled: Bool
        let matchEnabled: Bool
        let newMessageEnabled: Bool
        let doNotDisturbEnabled: Bool
        let doNotDisturbStart: String
        let doNotDisturbEnd: String
    }

    func load() async {
        guard let prefs: Prefs = try? await APIClient.shared.get("/notifications/preferences") else { return }
        newLike = prefs.newLikeEnabled
        match = prefs.matchEnabled
        newMessage = prefs.newMessageEnabled
        dnd = prefs.doNotDisturbEnabled
        if let s = prefs.doNotDisturbStart { dndStart = s }
        if let e = prefs.doNotDisturbEnd { dndEnd = e }
    }

    func saveNotifications() async {
        _ = try? await APIClient.shared.patch("/notifications/preferences", body: UpdatePrefs(newLikeEnabled: newLike, matchEnabled: match, newMessageEnabled: newMessage, doNotDisturbEnabled: dnd, doNotDisturbStart: dndStart, doNotDisturbEnd: dndEnd)) as Prefs
    }
}
