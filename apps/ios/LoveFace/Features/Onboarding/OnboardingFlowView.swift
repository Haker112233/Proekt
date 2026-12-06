import SwiftUI

/// Вход и регистрация (упрощённый, но рабочий маршрут реального API):
/// e-mail+пароль → телефон+SMS-код → дата рождения (18+) → анкета в профиле.
/// Соц. вход (Apple/Google/VK) — заглушки, т.к. ключей нет (Q10): кнопки показываются,
/// но честно сообщают «не настроено» вместо имитации входа.
struct OnboardingFlowView: View {
    private enum Mode { case login, register }
    @State private var mode: Mode = .login

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                    Text("LoveFace").font(Theme.Font.largeTitle).foregroundStyle(Theme.Color.textPrimary)
                    Text("Знакомства 18+. Бесплатно, без подписок и рекламы.")
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                .padding(.top, Theme.Spacing.xxl)

                Picker("", selection: $mode) {
                    Text("Вход").tag(Mode.login)
                    Text("Регистрация").tag(Mode.register)
                }
                .pickerStyle(.segmented)

                if mode == .login {
                    LoginView()
                } else {
                    RegisterView()
                }

                SocialLoginRow()
                    .padding(.top, Theme.Spacing.sm)

                ServerSection()
                    .padding(.top, Theme.Spacing.sm)

                Text("Продолжая, вы принимаете правила и политику конфиденциальности и подтверждаете, что вам 18+.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            .padding(Theme.Spacing.lg)
        }
        .background(Theme.Color.background.ignoresSafeArea())
    }
}

/// Выбор сервера прямо в приложении: сборка ставится на iPhone без Xcode,
/// поэтому адрес API (туннель) можно ввести и проверить здесь же.
private struct ServerSection: View {
    @EnvironmentObject var session: SessionStore
    @State private var field = ServerConfig.current.absoluteString
    @State private var status: String?
    @State private var ok = false
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Text("Сервер")
                .font(Theme.Font.captionBold)
                .foregroundStyle(Theme.Color.textSecondary)
            HStack(spacing: Theme.Spacing.xs) {
                TextField("https://адрес-сервера", text: $field)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .font(Theme.Font.caption)
                    .padding(Theme.Spacing.sm)
                    .background(Theme.Color.surface, in: RoundedRectangle(cornerRadius: 10))
                Button("Проверить") { Task { await check() } }
                    .buttonStyle(SecondaryButtonStyle())
                    .frame(width: 120)
                    .disabled(busy)
            }
            if let status {
                Text(status)
                    .font(Theme.Font.caption)
                    .foregroundStyle(ok ? Theme.Color.success : Theme.Color.warning)
            }
            Button("Войти в демо-аккаунт") { Task { await demoLogin() } }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(busy)
            Text("Демо: demo@loveface.test / DemoPass123! — анкеты и чаты уже заполнены.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
        }
    }

    private func apply() -> Bool {
        guard let url = ServerConfig.normalize(field) else {
            status = "Некорректный адрес сервера"; ok = false; return false
        }
        ServerConfig.set(url.absoluteString)
        field = url.absoluteString
        return true
    }

    private func check() async {
        guard apply() else { return }
        busy = true; status = nil
        do {
            struct ServerHealth: Decodable { let status: String }
            let h: ServerHealth = try await APIClient.shared.getPublic("/health")
            status = "Сервер отвечает: \(h.status)"; ok = true
        } catch {
            status = (error as? LocalizedError)?.errorDescription ?? "Сервер не отвечает"
            ok = false
        }
        busy = false
    }

    private func demoLogin() async {
        guard apply() else { return }
        busy = true; status = "Подключаюсь…"
        do {
            struct DemoLoginResult: Decodable { let tokens: TokenPair }
            let r: DemoLoginResult = try await APIClient.shared.postPublic(
                "/auth/login/email",
                body: [ "email": "demo@loveface.test", "password": "DemoPass123!" ])
            TokenStore.shared.save(access: r.tokens.accessToken, refresh: r.tokens.refreshToken)
            let me = try? await APIClient.shared.get("/profiles/me") as MyProfile
            status = "Готово"; ok = true
            await session.didAuthenticate(tokens: r.tokens, profile: me?.profile)
        } catch {
            status = (error as? LocalizedError)?.errorDescription ?? "Не удалось войти в демо"
            ok = false
        }
        busy = false
    }
}

private struct SocialLoginRow: View {
    @State private var hint: String?
    var body: some View {
        VStack(spacing: Theme.Spacing.xs) {
            HStack(spacing: Theme.Spacing.sm) {
                ForEach(["Apple", "Google", "VK"], id: \.self) { provider in
                    Button(provider) { hint = "Вход через \(provider) не настроен: нет ключей провайдера (Q10)." }
                        .buttonStyle(SecondaryButtonStyle())
                }
            }
            if let hint {
                Text(hint).font(Theme.Font.caption).foregroundStyle(Theme.Color.warning)
            }
        }
    }
}

private struct LoginView: View {
    @EnvironmentObject var session: SessionStore
    @State private var email = ""
    @State private var password = ""
    @State private var error: String?
    @State private var isLoading = false

    var body: some View {
        VStack(spacing: Theme.Spacing.md) {
            LabeledField(title: "E-mail", placeholder: "you@example.com", text: $email, keyboard: .emailAddress, errorText: error)
            LabeledField(title: "Пароль", placeholder: "Минимум 8 символов", text: $password, secure: true)
            Button("Войти") { Task { await login() } }
                .buttonStyle(PrimaryButtonStyle(isLoading: isLoading))
                .disabled(isLoading || email.isEmpty || password.isEmpty)
        }
    }

    private func login() async {
        isLoading = true; error = nil
        do {
            let result: LoginResult = try await APIClient.shared.postPublic("/auth/login/email", body: LoginDTO(email: email.trimmingCharacters(in: .whitespaces), password: password))
            let profile = try? await profileAfterAuth(token: result.tokens.accessToken)
            await session.didAuthenticate(tokens: result.tokens, profile: profile?.profile)
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? "Не удалось войти"
        }
        isLoading = false
    }

    private func profileAfterAuth(token: String) async throws -> MyProfile? {
        TokenStore.shared.updateAccess(token)
        return try await APIClient.shared.get("/profiles/me") as MyProfile
    }
}

private struct RegisterView: View {
    @EnvironmentObject var session: SessionStore
    @State private var email = ""
    @State private var password = ""
    @State private var phone = "+7"
    @State private var code = ""
    @State private var birthDate = Calendar.current.date(byAdding: .year, value: -25, to: Date()) ?? Date()
    @State private var codeSent = false
    @State private var devCode: String?
    @State private var error: String?
    @State private var isLoading = false

    private var iso: DateFormatter {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = TimeZone(identifier: "UTC"); return f
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            LabeledField(title: "E-mail", placeholder: "you@example.com", text: $email, keyboard: .emailAddress)
            LabeledField(title: "Пароль", placeholder: "Минимум 8 символов", text: $password, secure: true)
            HStack(alignment: .bottom, spacing: Theme.Spacing.sm) {
                LabeledField(title: "Телефон", placeholder: "+79990000000", text: $phone, keyboard: .phonePad)
                Button(codeSent ? "Отправлен" : "Код") { Task { await requestCode() } }
                    .buttonStyle(SecondaryButtonStyle())
                    .frame(width: 120)
                    .disabled(codeSent)
            }
            if let devCode {
                Text("Тестовый код (dev-режим): \(devCode)")
                    .font(Theme.Font.captionBold)
                    .foregroundStyle(Theme.Color.warning)
            }
            LabeledField(title: "Код из SMS", placeholder: "6 цифр", text: $code, keyboard: .numberPad)
            DatePicker("Дата рождения", selection: $birthDate, in: Date.distantPast...Date(), displayedComponents: .date)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textPrimary)
            Text("Возраст не редактируется свободно: исправление — через поддержку.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
            if let error {
                Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
            }
            Button("Создать аккаунт") { Task { await register() } }
                .buttonStyle(PrimaryButtonStyle(isLoading: isLoading))
                .disabled(isLoading || !codeSent || code.count < 4)
        }
    }

    private func requestCode() async {
        error = nil
        do {
            let res: PhoneCodeResult = try await APIClient.shared.postPublic("/auth/phone/request-code", body: PhoneRequestDTO(phone: phone, purpose: "REGISTRATION"))
            codeSent = true
            devCode = res.devCode
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? "Не удалось отправить код"
        }
    }

    private func register() async {
        isLoading = true; error = nil
        do {
            let result: RegisterResult = try await APIClient.shared.postPublic("/auth/register/email", body: RegisterDTO(email: email.trimmingCharacters(in: .whitespaces), password: password, phone: phone, phoneCode: code, birthDate: iso.string(from: birthDate)))
            TokenStore.shared.save(access: result.tokens.accessToken, refresh: result.tokens.refreshToken)
            let profile = try? await APIClient.shared.get("/profiles/me") as MyProfile
            await session.didAuthenticate(tokens: result.tokens, profile: profile?.profile)
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? "Не удалось зарегистрироваться"
        }
        isLoading = false
    }
}
