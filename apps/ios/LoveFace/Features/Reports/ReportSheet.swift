import SwiftUI

/// Жалоба на человека: выбор причины и обязательное описание,
/// если выбрано «Другое». Жалоба уходит владельцу в админку.
struct ReportSheet: View {
    let person: Person
    var source: Report.Source = .profile
    /// Вызывается после отправки (например, закрыть анкету).
    var onSent: (() -> Void)? = nil

    @Environment(\.dismiss) private var dismiss

    @State private var category: ReportReason?
    @State private var details = ""
    @State private var error: String?
    @State private var sent = false
    @FocusState private var detailsFocused: Bool

    private var needsDetails: Bool { category == .other }
    private var canSend: Bool {
        guard let category else { return false }
        if needsDetails { return !details.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return true
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                    HStack(spacing: Theme.Spacing.sm) {
                        AvatarView(photoID: person.mainPhotoID, name: person.displayName, size: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Жалоба на \(person.displayName)")
                                .font(Theme.Font.bodyStrong)
                            Text("Жалоба придёт владельцу приложения. Анонимно.")
                                .font(Theme.Font.caption2)
                                .foregroundStyle(Theme.Color.textSecondary)
                        }
                    }

                    VStack(spacing: Theme.Spacing.xs) {
                        ForEach(ReportReason.allCases) { reason in
                            Button {
                                category = reason
                                error = nil
                                if reason == .other { detailsFocused = true }
                            } label: {
                                HStack(spacing: Theme.Spacing.sm) {
                                    Image(systemName: category == reason ? "largecircle.fill.circle" : "circle")
                                        .foregroundStyle(category == reason ? Theme.Color.accent : Theme.Color.textSecondary)
                                    Text(reason.title)
                                        .font(Theme.Font.body)
                                        .foregroundStyle(Theme.Color.textPrimary)
                                    Spacer()
                                }
                                .padding(Theme.Spacing.sm)
                                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                        Text(needsDetails ? "Опишите, что произошло (обязательно)" : "Подробности (необязательно)")
                            .font(Theme.Font.captionBold)
                            .foregroundStyle(needsDetails ? Theme.Color.accent : Theme.Color.textSecondary)
                        TextField("Что случилось: слова, поступки, время…", text: $details, axis: .vertical)
                            .lineLimit(3...8)
                            .focused($detailsFocused)
                            .font(Theme.Font.body)
                            .padding(Theme.Spacing.sm)
                            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                            .overlay(
                                RoundedRectangle(cornerRadius: Theme.Radius.md)
                                    .stroke(error != nil ? Theme.Color.danger : Theme.Color.border, lineWidth: 1)
                            )
                        if let error {
                            Text(error).font(Theme.Font.caption2).foregroundStyle(Theme.Color.danger)
                        }
                    }

                    Button("Отправить жалобу") { send() }
                        .buttonStyle(CompactPrimaryButtonStyle())
                        .disabled(!canSend)

                    Button("Отмена", role: .cancel) { dismiss() }
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.Color.textSecondary)
                        .frame(maxWidth: .infinity)
                }
                .padding(Theme.Spacing.md)
            }
            .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.background.ignoresSafeArea())
            .overlay {
                if sent { sentBanner }
            }
            .navigationTitle("Пожаловаться")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Закрыть") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    private var sentBanner: some View {
        VStack(spacing: Theme.Spacing.sm) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 44))
                .foregroundStyle(Theme.Color.success)
            Text("Жалоба отправлена")
                .font(Theme.Font.headline)
            Text("Владелец приложения увидит её в админке.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
        }
        .padding(Theme.Spacing.xl)
        .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surface))
        .transition(.scale.combined(with: .opacity))
    }

    private func send() {
        guard let category else { return }
        let trimmed = details.trimmingCharacters(in: .whitespacesAndNewlines)
        if needsDetails && trimmed.isEmpty {
            error = "Опишите, что именно не так — без этого жалобу не принять."
            return
        }
        let ok = LocalStore.shared.submitReport(
            person: person,
            category: category.title,
            details: trimmed,
            source: source
        )
        if ok {
            withAnimation { sent = true }
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 900_000_000)
                dismiss()
                onSent?()
            }
        } else {
            error = "Опишите, что именно не так — без этого жалобу не принять."
        }
    }
}
