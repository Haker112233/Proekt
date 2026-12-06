import SwiftUI

/// Вход и регистрация по номеру телефона с кодом из SMS.
/// Один номер = один аккаунт. Код живёт 5 минут, запросить заново — через 60 секунд.
struct PhoneAuthView: View {
    @Environment(Session.self) private var session
    private let auth = AuthService.shared

    @State private var step: Step = .phone
    @State private var phone = ""
    @State private var code = ""
    @State private var error: String?
    @State private var isSending = false
    @State private var secondsLeft = 0
    @State private var timer: Timer?
    @State private var showRules = false
    @State private var showDiagnostics = false

    private enum Step { case phone, code }

    @State private var countryCode = "7"

    /// Полный номер: код страны + введённые цифры.
    private var fullPhone: String {
        let digits = phone.filter(\.isNumber)
        return "+" + countryCode + digits
    }

    /// Пересобирает номер при смене кода страны, сохраняя местные цифры.
    static func mask(_ phone: String, code: String) -> String {
        String(phone.filter(\.isNumber).prefix(code == "7" ? 10 : 12))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                header
                if step == .phone { phoneStep } else { codeStep }
                footer
            }
            .padding(Theme.Spacing.lg)
            .padding(.top, Theme.Spacing.xl)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.background.ignoresSafeArea())
        .dismissKeyboardOnTap()
        .sheet(isPresented: $showRules) { RulesSheet() }
        .sheet(isPresented: $showDiagnostics) {
            NavigationStack {
                AdminDiagnosticsView()
                    .toolbar { ToolbarItem(placement: .topBarLeading) { Text("Диагностика входа").font(Theme.Font.captionBold) } }
            }
            .preferredColorScheme(.dark)
        }
        .onDisappear { timer?.invalidate() }
    }

    // MARK: Шапка

    private var header: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            ZStack {
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .fill(Theme.Color.accentGradient)
                    .frame(width: 64, height: 64)
                Image(systemName: "heart.fill")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(.white)
            }
            .padding(.bottom, Theme.Spacing.sm)

            Text(step == .phone ? "LoveFace" : "Введите код")
                .font(Theme.Font.largeTitle)
                .foregroundStyle(Theme.Color.textPrimary)

            Text(step == .phone
                 ? "Знакомства рядом. Вход по номеру телефона — без паролей и лишних анкет."
                 : "Мы отправили код на \(PhoneValidator.formatted(fullPhone)). Введите 6 цифр из SMS.")
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Шаг 1 — телефон

    private var phoneStep: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            // Номер: «+7» подставляется автоматически, код страны можно сменить.
            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                Text("Номер телефона")
                    .font(Theme.Font.captionBold)
                    .foregroundStyle(Theme.Color.textSecondary)
                HStack(spacing: Theme.Spacing.xs) {
                    Menu {
                        Button("+7 Россия / Казахстан") { countryCode = "7"; phone = Self.mask(phone, code: "7") }
                        Button("+375 Беларусь") { countryCode = "375"; phone = Self.mask(phone, code: "375") }
                        Button("+380 Украина") { countryCode = "380"; phone = Self.mask(phone, code: "380") }
                        Button("+49 Германия") { countryCode = "49"; phone = Self.mask(phone, code: "49") }
                        Button("+972 Израиль") { countryCode = "972"; phone = Self.mask(phone, code: "972") }
                        Button("+995 Грузия") { countryCode = "995"; phone = Self.mask(phone, code: "995") }
                        Button("+374 Армения") { countryCode = "374"; phone = Self.mask(phone, code: "374") }
                        Button("+994 Азербайджан") { countryCode = "994"; phone = Self.mask(phone, code: "994") }
                        Button("+1 США / Канада") { countryCode = "1"; phone = Self.mask(phone, code: "1") }
                        Button("+44 Великобритания") { countryCode = "44"; phone = Self.mask(phone, code: "44") }
                    } label: {
                        HStack(spacing: 4) {
                            Text("+\(countryCode)")
                            Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold))
                        }
                        .font(Theme.Font.bodyStrong)
                        .padding(.horizontal, Theme.Spacing.md)
                        .frame(height: 46)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                    }
                    TextField("999 123-45-67", text: $phone)
                        .keyboardType(.numberPad)
                        .textContentType(.telephoneNumber)
                        .font(Theme.Font.body)
                        .padding(.horizontal, Theme.Spacing.md)
                        .frame(height: 46)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                }
                if let error {
                    Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
                }
                Text("Подойдёт любой мобильный. Другим людям номер не показывается. Аккаунтов на одном телефоне может быть сколько угодно.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
            }

            Button {
                Task { await sendCode() }
            } label: {
                Text("Получить код")
            }
            .buttonStyle(CompactPrimaryButtonStyle(isLoading: isSending, enabled: PhoneValidator.isValid(fullPhone)))
            .disabled(!PhoneValidator.isValid(fullPhone) || isSending)

            HStack(spacing: Theme.Spacing.xs) {
                Image(systemName: "lock.shield.fill")
                    .foregroundStyle(Theme.Color.success)
                Text("Код подтверждения приходит по SMS. Без него войти нельзя.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
        }
    }

    // MARK: Шаг 2 — код

    private var codeStep: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            CodeInput(code: $code, length: 6, onSubmit: { Task { await verify() } })

            if let error {
                Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
            }

            if let fallback = auth.fallbackCode {
                VStack(alignment: .leading, spacing: Theme.Spacing.xxs) {
                    Text("SMS-шлюз не подключён")
                        .font(Theme.Font.captionBold)
                        .foregroundStyle(Theme.Color.warning)
                    Text("Код для входа: \(fallback)")
                        .font(.system(size: 26, weight: .bold, design: .monospaced))
                        .foregroundStyle(Theme.Color.textPrimary)
                    Text("Введите его вручную. Чтобы код приходил по SMS, владелец подключает шлюз в админ-панели.")
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(Theme.Spacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
                .overlay(RoundedRectangle(cornerRadius: Theme.Radius.md).stroke(Theme.Color.warning.opacity(0.5), lineWidth: 1))
            }



            Button {
                Task { await verify() }
            } label: {
                Text("Подтвердить")
            }
            .buttonStyle(PrimaryButtonStyle(isLoading: isSending, enabled: code.filter(\.isNumber).count == 6))
            .disabled(code.filter(\.isNumber).count != 6 || isSending)

            HStack(spacing: Theme.Spacing.md) {
                Button(secondsLeft > 0 ? "Отправить снова через \(secondsLeft) с" : "Отправить код ещё раз") {
                    Task { await sendCode() }
                }
                .font(Theme.Font.captionBold)
                .foregroundStyle(secondsLeft > 0 ? Theme.Color.textSecondary : Theme.Color.accent)
                .disabled(secondsLeft > 0)

                Button("Изменить номер") {
                    auth.cancel()
                    step = .phone
                    code = ""
                    error = nil
                }
                .font(Theme.Font.captionBold)
                .foregroundStyle(Theme.Color.textSecondary)
            }
        }
    }

    // MARK: Подвал

    private var footer: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            Text("Продолжая, вы подтверждаете, что вам 18+, и принимаете условия:")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
            HStack(spacing: Theme.Spacing.sm) {
                Button("Правила") { showRules = true }
                Button("Конфиденциальность") { showRules = true }
            }
            Button {
                showDiagnostics = true
            } label: {
                Text("Не получается войти?")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            .padding(.top, Theme.Spacing.xs)
            .font(Theme.Font.captionBold)
            .foregroundStyle(Theme.Color.accentSoft)
        }
        .padding(.top, Theme.Spacing.lg)
    }

    // MARK: Действия

    private func sendCode() async {
        error = nil
        isSending = true
        do {
            try await auth.requestCode(phone: fullPhone)
            step = .code
            code = ""
            startTimer()
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? "Не удалось отправить код"
        }
        isSending = false
    }

    private func verify() async {
        error = nil
        isSending = true
        do {
            try auth.verify(code)
            timer?.invalidate()
            session.completePhone()
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? "Неверный код"
            code = ""
        }
        isSending = false
    }

    private func startTimer() {
        timer?.invalidate()
        secondsLeft = Int(auth.resendCooldown)
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            Task { @MainActor in
                if secondsLeft > 0 { secondsLeft -= 1 } else { timer?.invalidate() }
            }
        }
    }
}

/// Поле ввода кода: 6 ячеек, скрытый системный ввод — так удобнее на iPhone.
struct CodeInput: View {
    @Binding var code: String
    var length = 6
    var onSubmit: () -> Void

    @FocusState private var focused: Bool

    var body: some View {
        ZStack {
            TextField("", text: $code)
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .focused($focused)
                .opacity(0.02)
                .onChange(of: code) { _, value in
                    let digits = String(value.filter(\.isNumber).prefix(length))
                    if digits != value { code = digits }
                    if digits.count == length { onSubmit() }
                }
            HStack(spacing: Theme.Spacing.xs) {
                ForEach(0..<length, id: \.self) { index in
                    let chars = Array(code)
                    let filled = index < chars.count
                    Text(filled ? String(chars[index]) : "")
                        .font(Theme.Font.title)
                        .foregroundStyle(Theme.Color.textPrimary)
                        .frame(width: 44, height: 56)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                        .overlay(
                            RoundedRectangle(cornerRadius: Theme.Radius.md)
                                .stroke(filled ? Theme.Color.accent : Theme.Color.border, lineWidth: filled ? 2 : 1)
                        )
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 56)
        .contentShape(Rectangle())
        .onTapGesture { focused = true }
        .onAppear { focused = true }
    }
}

/// Правовые тексты — открываются из входа и настроек.
struct RulesSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var tab = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("", selection: $tab) {
                    Text("Правила").tag(0)
                    Text("Конфиденциальность").tag(1)
                }
                .pickerStyle(.segmented)
                .padding(Theme.Spacing.md)

                ScrollView {
                    Text(tab == 0 ? Rules.rules : Rules.privacy)
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.Color.textPrimary)
                        .padding(Theme.Spacing.lg)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .background(Theme.Color.background.ignoresSafeArea())
        .dismissKeyboardOnTap()
            .navigationTitle(tab == 0 ? "Правила" : "Конфиденциальность")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Готово") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}
