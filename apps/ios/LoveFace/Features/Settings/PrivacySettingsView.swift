import SwiftUI

/// Приватность: видимость профиля, онлайн-статус, расстояние, вступительные сообщения,
/// и экспорт моих данных (право субъекта ПДн). Экспорт отдаётся сервером как JSON —
/// показываем сводку и срок действия ссылки не обещаем (файл не хранится на сервере).
struct PrivacySettingsView: View {
    @StateObject private var model = PrivacyViewModel()
    @State private var showExport = false

    var body: some View {
        List {
            Section("Видимость") {
                Picker("Кто видит анкету", selection: $model.visibility) {
                    Text("Все пользователи").tag("PUBLIC")
                    Text("Скрыта из ленты").tag("HIDDEN")
                }
                Toggle("Показывать, что я онлайн", isOn: $model.showOnline)
                Toggle("Показывать расстояние", isOn: $model.showDistance)
            }

            Section("Вступительные сообщения") {
                Toggle("Принимать вступительные", isOn: $model.acceptIntroMessages)
                Toggle("Только от верифицированных", isOn: $model.introFromVerifiedOnly)
                    .disabled(!model.acceptIntroMessages)
            }

            Section {
                Button("Сохранить") { Task { await model.save() } }
                    .disabled(model.isSaving)
                if let error = model.errorText {
                    Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
                }
                if model.saved {
                    Text("Сохранено").font(Theme.Font.caption).foregroundStyle(Theme.Color.success)
                }
            }

            Section("Мои данные") {
                Button("Скачать копию данных") { Task { await model.exportData() } }
                    .disabled(model.isExporting)
                if model.isExporting {
                    HStack { ProgressView(); Text("Готовим файл…").foregroundStyle(Theme.Color.textSecondary) }
                }
                if let summary = model.exportSummary {
                    Text(summary).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                }
                Text("Копия содержит анкету, сообщения (до 5 000), лайки, избранное и настройки. Пароли и данные других людей не включаются.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle("Приватность")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load() }
    }
}

@MainActor
final class PrivacyViewModel: ObservableObject {
    @Published var visibility = "PUBLIC"
    @Published var showOnline = true
    @Published var showDistance = true
    @Published var acceptIntroMessages = true
    @Published var introFromVerifiedOnly = false
    @Published var isSaving = false
    @Published var saved = false
    @Published var errorText: String?
    @Published var isExporting = false
    @Published var exportSummary: String?

    private struct Settings: Codable {
        var showOnline: Bool
        var showDistance: Bool
        var acceptIntroMessages: Bool
        var introFromVerifiedOnly: Bool
        var visibility: String
    }

    private struct ExportPayload: Decodable {
        let exportedAt: String
        let truncated: Truncated?
        struct Truncated: Decodable { let messages: Bool; let views: Bool }
    }

    func load() async {
        guard let settings: Settings = try? await APIClient.shared.get("/privacy/settings") else { return }
        showOnline = settings.showOnline
        showDistance = settings.showDistance
        acceptIntroMessages = settings.acceptIntroMessages
        introFromVerifiedOnly = settings.introFromVerifiedOnly
        visibility = settings.visibility
    }

    func save() async {
        isSaving = true
        saved = false
        errorText = nil
        defer { isSaving = false }
        let body = Settings(
            showOnline: showOnline,
            showDistance: showDistance,
            acceptIntroMessages: acceptIntroMessages,
            introFromVerifiedOnly: introFromVerifiedOnly,
            visibility: visibility
        )
        do {
            let _: Settings = try await APIClient.shared.patch("/privacy/settings", body: body)
            saved = true
        } catch {
            errorText = "Не удалось сохранить. Проверьте соединение."
        }
    }

    func exportData() async {
        isExporting = true
        exportSummary = nil
        defer { isExporting = false }
        do {
            let payload: ExportPayload = try await APIClient.shared.post("/privacy/export", body: Optional<Settings>.none)
            let date = payload.exportedAt.replacingOccurrences(of: "T", with: " ").prefix(19)
            exportSummary = "Копия готова (данные на \(date)). Для получения файла обратитесь в поддержку — в этой версии файл не сохраняется на устройстве."
        } catch {
            exportSummary = "Не удалось подготовить копию. Попробуйте позже."
        }
    }
}
