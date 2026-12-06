import Foundation
import Observation

/// Состояние сессии: телефон подтверждён, анкета создана, что показывать.
/// Всё хранится на устройстве — приложение работает самостоятельно.
@Observable
@MainActor
final class Session {
    var isRestoring = true
    var toast: String?
    /// Принудительный показ онбординга (например, из профиля).
    var forceOnboarding = false

    private let store = LocalStore.shared
    /// Монотонная версия данных — заставляет интерфейс перерисоваться
    /// после изменений в локальной базе (она не входит в Observation-граф Session).
    var revision = 0

    // MARK: Готовность

    /// Зависит от наблюдаемого AuthService — экран входа переключится сразу.
    var hasVerifiedPhone: Bool { AuthService.shared.isPhoneVerified }

    var verifiedPhone: String { AuthService.shared.verifiedPhone ?? "" }

    var profile: UserProfile? { store.profile }

    /// Пускаем в приложение, если номер подтверждён. Анкету можно заполнить позже —
    /// как в приложениях знакомств: сначала вход, потом онбординг.
    var isAuthorized: Bool { hasVerifiedPhone }

    /// Нужен ли онбординг.
    var needsOnboarding: Bool { profile == nil }

    var incomingLikeCount: Int { _ = revision; return store.incoming.count }
    var unreadCount: Int { _ = revision; return store.chats.reduce(0) { $0 + $1.unreadCount } }
    var matchCount: Int { _ = revision; return store.matches.count }

    /// Обновляет счётчики на вкладках и уведомляет подписчиков.
    func refreshCounts() { revision &+= 1 }

    // MARK: Действия

    func restore() async {
        isRestoring = false
        // Наполнение каталога для показа интерфейса — отключается в админке.
        if AdminSettings.samplesEnabled, hasVerifiedPhone {
            store.seedCatalogIfNeeded(includeSamples: true)
        }
    }

    func completePhone() {
        store.seedCatalogIfNeeded(includeSamples: AdminSettings.samplesEnabled)
        // Если этот номер уже регистрировался на телефоне — сразу его анкета,
        // иначе покажем онбординг и заполним новую.
        let phone = AuthService.shared.verifiedPhone ?? ""
        if let saved = store.profile(for: phone) {
            LocalStore.shared.saveProfile(saved)
        }
    }

    /// Войти в другой аккаунт с этого телефона: выходим из текущего,
    /// номер подтверждаем кодом — анкета подставится сама.
    func switchTo(_ account: UserProfile) {
        clearOnboardingOnly()
        AuthService.shared.clearVerification()
        AuthService.shared.markVerified(account.phone)
        LocalStore.shared.saveProfile(account)
        store.seedCatalogIfNeeded(includeSamples: AdminSettings.samplesEnabled)
    }

    /// Сброс анкеты без удаления других аккаунтов.
    func clearOnboardingOnly() {
        store.clearCurrentProfile()
    }

    func completeOnboarding(_ profile: UserProfile) {
        var profile = profile
        // Публичная страница с постами и подписчиками — только у владельца.
        profile.hasPublicPage = AdminSettings.isOwner(profile.phone)
        store.saveProfile(profile)
        store.seedCatalogIfNeeded(includeSamples: AdminSettings.samplesEnabled)
        forceOnboarding = false
        showToast("Анкета готова — вас уже видят в ленте")
    }

    func updateProfile(_ mutate: (inout UserProfile) -> Void) {
        guard var profile = store.profile else { return }
        mutate(&profile)
        store.saveProfile(profile)
    }

    func logout() {
        AuthService.shared.clearVerification()
        showToast("Вы вышли из аккаунта")
    }

    func deleteAccount() {
        store.deleteAccount()
        AuthService.shared.clearVerification()
        AdminSettings.keepAdminAccess()
    }

    /// Выбранная вкладка (нужно, чтобы кнопки «К знакомствам» переключали раздел).
    var selectedTab = 0
    /// Чат, который нужно открыть сразу после переключения на вкладку «Чаты».
    var openChatID: String?

    func selectTab(_ index: Int) { selectedTab = index }

    func startOnboarding() { forceOnboarding = true }
    func finishForcedOnboarding() { forceOnboarding = false }

    func showToast(_ text: String) {
        toast = text
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if toast == text { toast = nil }
        }
    }
}
