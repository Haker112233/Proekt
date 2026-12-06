import SwiftUI

/// Аккаунты на этом телефоне.
///
/// Раньше приложение блокировало вход фразой «на этом телефоне уже есть аккаунт».
/// Теперь так нельзя: аккаунтов сколько угодно, единственное условие — номер и SMS.
struct AccountsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(Session.self) private var session

    @State private var confirmSwitch: UserProfile?

    private var accounts: [UserProfile] { LocalStore.shared.accounts }
    private var currentID: String? { LocalStore.shared.profile?.id }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(accounts) { account in
                        Button {
                            guard account.id != currentID else { return }
                            confirmSwitch = account
                        } label: {
                            row(account)
                        }
                        .buttonStyle(.plain)
                        .listRowBackground(Theme.Color.surface)
                    }
                } header: {
                    Text("Войти без нового SMS не получится — так безопаснее")
                } footer: {
                    Text("Выберите аккаунт — номер подтвердится кодом из SMS, анкета и переписка подтянутся сами.")
                        .font(Theme.Font.caption2)
                }

                Section {
                    Button {
                        session.logout()
                        dismiss()
                    } label: {
                        Label("Войти в другой номер", systemImage: "plus.circle.fill")
                            .foregroundStyle(Theme.Color.accent)
                    }
                    .listRowBackground(Theme.Color.surface)

                    Text("Хоть каждый день новый аккаунт — на одном телефоне их может быть сколько угодно. Главное — доступ к номеру для SMS.")
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                        .listRowBackground(Theme.Color.surface)
                } footer: {
                    Text("Удалять аккаунты из списка можно в любой момент — данные стираются.")
                        .font(Theme.Font.caption2)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Аккаунты")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Закрыть") { dismiss() }
                }
            }
            .confirmationDialog(
                "Войти в \(confirmSwitch?.displayName ?? "аккаунт")?",
                isPresented: Binding(get: { confirmSwitch != nil }, set: { if !$0 { confirmSwitch = nil } }),
                titleVisibility: .visible
            ) {
                Button("Войти") {
                    if let account = confirmSwitch {
                        session.switchTo(account)
                        dismiss()
                    }
                }
                Button("Отмена", role: .cancel) { confirmSwitch = nil }
            } message: {
                Text("Вы выйдете из текущего аккаунта. Остальные аккаунты останутся на телефоне.")
            }
        }
        .preferredColorScheme(.dark)
    }

    private func row(_ account: UserProfile) -> some View {
        HStack(spacing: Theme.Spacing.sm) {
            AvatarView(photoID: account.photoIDs.first, name: account.displayName, size: 44)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(account.displayName.isEmpty ? "Без имени" : account.displayName)
                        .font(Theme.Font.bodyStrong)
                        .foregroundStyle(Theme.Color.textPrimary)
                    if account.id == currentID {
                        Text("сейчас")
                            .font(Theme.Font.caption2)
                            .foregroundStyle(Theme.Color.success)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(Theme.Color.success.opacity(0.15)))
                    }
                }
                Text(PhoneValidator.formatted(account.phone))
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            Spacer()
            if account.id != currentID {
                Image(systemName: "arrow.right.circle")
                    .foregroundStyle(Theme.Color.accent)
            }
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

/// Открытие экрана аккаунтов из настроек — через sheet, чтобы не плодить
/// NavigationStack-ветки в большом List.
struct AccountsButton: View {
    @State private var show = false

    var body: some View {
        Button { show = true } label: {
            Label("Аккаунты на телефоне", systemImage: "person.2.badge.plus")
        }
        .sheet(isPresented: $show) { AccountsSheet() }
    }
}
