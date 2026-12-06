import SwiftUI

/// Удаление аккаунта (требование App Store 5.1.1(v) и право субъекта ПДн).
/// Шаги: объяснение последствий → подтверждение вводом слова → запрос.
/// После запроса сессии отзываются сервером, поэтому локально выполняется выход.
struct AccountDeletionView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss

    @State private var confirmText = ""
    @State private var reason = ""
    @State private var isSubmitting = false
    @State private var errorText: String?
    @State private var requested = false
    @State private var deadline: Date?
    @State private var recoveryToken: String?

    private let confirmationWord = "УДАЛИТЬ"

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                    if requested {
                        requestedContent
                    } else {
                        explanationContent
                    }
                }
                .padding(Theme.Spacing.lg)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Удалить аккаунт")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Отмена") { dismiss() }
                }
            }
        }
    }

    // MARK: - Content

    private var explanationContent: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
            Text("Что произойдёт")
                .font(Theme.Font.headline)
                .foregroundStyle(Theme.Color.textPrimary)

            bullet("Профиль и анкета будут скрыты сразу, вход в аккаунт заблокирован.")
            bullet("Все сессии на всех устройствах завершатся.")
            bullet("В течение 30 дней аккаунт можно восстановить.")
            bullet("После этого данные профиля обезличиваются: имя, фото и описание удаляются.")
            bullet("Переписка собеседников при этом не становится видна вам — доступ закрыт сразу.")

            Text("Что останется")
                .font(Theme.Font.headline)
                .foregroundStyle(Theme.Color.textPrimary)
            bullet("Технические журналы безопасности — в объёме, требуемом законом (сроки уточняются юридической политикой).")
            bullet("Ваши сообщения у собеседников не удаляются из их чатов.")

            TextField("Причина (необязательно)", text: $reason, axis: .vertical)
                .textInputAutocapitalization(.sentences)
                .padding(Theme.Spacing.md)
                .background(Theme.Color.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.md, style: .continuous))
                .foregroundStyle(Theme.Color.textPrimary)

            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                Text("Чтобы подтвердить, введите слово «\(confirmationWord)»")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
                TextField(confirmationWord, text: $confirmText)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .padding(Theme.Spacing.md)
                    .background(Theme.Color.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.md, style: .continuous))
                    .foregroundStyle(Theme.Color.textPrimary)
            }

            if let errorText {
                Text(errorText)
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.danger)
            }

            Button(role: .destructive) {
                Task { await requestDeletion() }
            } label: {
                HStack(spacing: Theme.Spacing.sm) {
                    if isSubmitting { ProgressView().tint(.white) }
                    Text(isSubmitting ? "Отправляем…" : "Удалить аккаунт")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity, minHeight: 48)
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.Color.danger)
            .disabled(confirmText.uppercased() != confirmationWord || isSubmitting)
            .accessibilityLabel("Удалить аккаунт навсегда после 30 дней")

            Text("Удаление бесплатно и не требует обращения в поддержку.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
        }
    }

    private var requestedContent: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            Image(systemName: "checkmark.circle")
                .font(.system(size: 44, weight: .light))
                .foregroundStyle(Theme.Color.success)
            Text("Запрос принят")
                .font(Theme.Font.title2)
                .foregroundStyle(Theme.Color.textPrimary)
            Text("Мы отправили запрос на удаление. Аккаунт скрыт, сессии завершены.")
                .foregroundStyle(Theme.Color.textSecondary)
            if let deadline {
                Text("Восстановление возможно до \(deadline.formatted(date: .long, time: .omitted)).")
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            Text("Передумали? Восстановите сейчас — без ввода пароля, по защищённому токену.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)

            Button("Восстановить аккаунт") {
                Task { await restoreNow() }
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.Color.accent)
            .frame(maxWidth: .infinity, minHeight: 48)
            .disabled(isSubmitting || recoveryToken == nil)

            Button("Выйти из приложения") {
                session.logoutLocal()
                dismiss()
            }
            .foregroundStyle(Theme.Color.textSecondary)
            .frame(maxWidth: .infinity, minHeight: 44)
        }
    }

    private func bullet(_ text: String) -> some View {
        HStack(alignment: .top, spacing: Theme.Spacing.sm) {
            Text("•").foregroundStyle(Theme.Color.accent)
            Text(text)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textSecondary)
        }
    }

    // MARK: - Networking

    private struct RequestBody: Encodable { let reason: String? }
    private struct RequestResult: Decodable {
        let requestId: String
        let status: String
        let restoreDeadlineAt: String
        let graceDays: Int
        let recoveryToken: String?
    }

    private struct RecoverResult: Decodable { let restored: Bool }
    private struct RecoverBody: Encodable { let token: String }

    /// Публичный маршрут: сессии уже отозваны, восстановление идёт по recoveryToken.
    private func restoreNow() async {
        guard let recoveryToken else { return }
        isSubmitting = true
        errorText = nil
        defer { isSubmitting = false }
        do {
            let result: RecoverResult = try await APIClient.shared.postPublic(
                "/account/deletion-request/recover",
                body: RecoverBody(token: recoveryToken)
            )
            if result.restored {
                // Сессии отозваны — просим войти заново.
                session.logoutLocal()
                dismiss()
            }
        } catch {
            errorText = "Не удалось восстановить. Войдите по e-mail и паролю — аккаунт ещё можно вернуть."
        }
    }

    private func requestDeletion() async {
        isSubmitting = true
        errorText = nil
        defer { isSubmitting = false }
        do {
            let result: RequestResult = try await APIClient.shared.post(
                "/account/deletion-request",
                body: RequestBody(reason: reason.isEmpty ? nil : reason)
            )
            let iso = ISO8601DateFormatter()
            iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            deadline = iso.date(from: result.restoreDeadlineAt)
                ?? ISO8601DateFormatter().date(from: result.restoreDeadlineAt)
            recoveryToken = result.recoveryToken
            requested = true
        } catch let APIError.server(code, message, _) where code == "RATE_LIMITED" {
            errorText = message
        } catch {
            errorText = "Не удалось отправить запрос. Попробуйте позже."
        }
    }
}
