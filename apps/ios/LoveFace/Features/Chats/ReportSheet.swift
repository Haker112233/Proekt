import SwiftUI

/// Жалоба на пользователя (требование App Store к UGC: жалоба доступна из переписки).
/// Отправляет `POST /reports` с типом PROFILE и категорией; комментарий необязателен.
struct ReportSheet: View {
    let targetProfileId: String
    let peerName: String
    let onFinish: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var category = "SPAM"
    @State private var details = ""
    @State private var isSending = false
    @State private var errorText: String?

    private struct Category: Identifiable {
        let id: String
        let title: String
    }

    private let categories: [Category] = [
        .init(id: "SPAM", title: "Спам или реклама"),
        .init(id: "INSULTS_THREATS", title: "Оскорбления, угрозы"),
        .init(id: "HARASSMENT", title: "Домогательства"),
        .init(id: "FAKE_ACCOUNT", title: "Фейковая анкета"),
        .init(id: "IMPERSONATION", title: "Выдаёт себя за другого"),
        .init(id: "INAPPROPRIATE_MEDIA", title: "Неприемлемые фото/видео"),
        .init(id: "FRAUD", title: "Мошенничество"),
        .init(id: "MINOR", title: "Похоже, пользователь младше 18"),
        .init(id: "OTHER", title: "Другое"),
    ]

    var body: some View {
        NavigationStack {
            Form {
                Section("Причина") {
                    Picker("Категория", selection: $category) {
                        ForEach(categories) { item in
                            Text(item.title).tag(item.id)
                        }
                    }
                }
                Section("Что произошло (необязательно)") {
                    TextField("Опишите ситуацию без личных данных", text: $details, axis: .vertical)
                        .lineLimit(3...6)
                }
                if let errorText {
                    Section {
                        Text(errorText).foregroundStyle(Theme.Color.danger)
                    }
                }
                Section {
                    Text("Жалоба попадёт к модераторам. Не отправляйте чужие персональные данные. Если вам угрожают — обратитесь в полицию.")
                        .font(Theme.Font.caption)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
            }
            .navigationTitle("Жалоба на \(peerName)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Отмена") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSending ? "Отправляем…" : "Отправить") {
                        Task { await send() }
                    }
                    .disabled(isSending)
                }
            }
        }
    }

    private struct ReportBody: Encodable {
        let targetType = "PROFILE"
        let targetId: String
        let category: String
        let description: String?
    }

    private struct ReportResult: Decodable {
        let reportId: String
        let caseId: String?
    }

    private func send() async {
        isSending = true
        defer { isSending = false }
        errorText = nil
        do {
            let result: ReportResult = try await APIClient.shared.post(
                "/reports",
                body: ReportBody(targetId: targetProfileId, category: category, description: details.isEmpty ? nil : details)
            )
            _ = result
            onFinish("Жалоба отправлена. Спасибо — модерация проверит.")
        } catch let APIError.server(_, message, _) {
            errorText = message
        } catch {
            errorText = "Не удалось отправить жалобу. Попробуйте позже."
        }
    }
}
