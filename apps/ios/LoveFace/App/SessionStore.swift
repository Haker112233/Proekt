import Foundation
import SwiftUI

/// Состояние авторизации приложения:
/// - восстанавливает сессию из Keychain при запуске (GET /profiles/me);
/// - держит профиль моего аккаунта;
/// - запускает/останавливает realtime;
/// - при 401 разлогинивает.
@MainActor
final class SessionStore: ObservableObject {
    enum Stage: Equatable {
        case loading
        case unauthenticated
        case authenticated
    }

    @Published private(set) var stage: Stage = .loading
    @Published private(set) var myProfile: ProfileDetail?
    @Published private(set) var profileCompleteness: Int = 0
    @Published var toast: String?

    private let api: APIClient
    private let realtime: RealtimeClient

    init(api: APIClient = .shared, realtime: RealtimeClient = .shared) {
        self.api = api
        self.realtime = realtime
    }

    func restore() async {
        guard TokenStore.shared.refreshToken != nil else {
            stage = .unauthenticated
            return
        }
        do {
            let me: MyProfile = try await api.get("/profiles/me")
            myProfile = me.profile
            profileCompleteness = me.profile.completeness ?? 0
            stage = .authenticated
            if let token = TokenStore.shared.accessToken { realtime.start(token: token) }
        } catch {
            // Нет сети — не разлогиниваем мгновенно: покажем офлайн-состояние, пользователь может выйти вручную.
            if case APIError.unauthorized = error {
                logoutLocal()
            } else {
                stage = .unauthenticated
            }
        }
    }

    func didAuthenticate(tokens: TokenPair, profile: ProfileDetail?) async {
        TokenStore.shared.save(access: tokens.accessToken, refresh: tokens.refreshToken)
        myProfile = profile
        profileCompleteness = profile?.completeness ?? 0
        stage = .authenticated
        realtime.start(token: tokens.accessToken)
    }

    func refreshProfile() async {
        do {
            let me: MyProfile = try await api.get("/profiles/me")
            myProfile = me.profile
            profileCompleteness = me.profile.completeness ?? 0
        } catch {
            // тихо: профиль мог быть ещё не создан
        }
    }

    func logout() {
        // best-effort отзыв сессии на сервере: POST /auth/logout требует Bearer access-токен
        Task { struct Ok: Decodable { let loggedOut: Bool? }
            _ = try? await api.post("/auth/logout") as Ok
        }
        logoutLocal()
    }

    /// Локальный выход (после удаления аккаунта сервер уже отозвал сессии).
    func logoutLocal() {
        TokenStore.shared.clear()
        realtime.stop()
        myProfile = nil
        profileCompleteness = 0
        stage = .unauthenticated
    }
}
