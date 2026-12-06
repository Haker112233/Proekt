import SwiftUI

@main
struct LoveFaceApp: App {
    @State private var session = Session()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .preferredColorScheme(.dark)
                .tint(Theme.Color.accent)
        }
    }
}

/// Маршрут: проверка номера → онбординг (анкета) → основное приложение.
struct RootView: View {
    @Environment(Session.self) private var session

    var body: some View {
        ZStack {
            Theme.Color.background.ignoresSafeArea()
            if session.isRestoring {
                ProgressView().tint(Theme.Color.accent)
            } else if session.isAuthorized, session.profile == nil || session.forceOnboarding {
                OnboardingFlowView(profile: session.profile ?? .empty(phone: SecureStore.get(SecureStore.verifiedPhone) ?? ""))
                    .transition(.opacity)
            } else if session.isAuthorized {
                MainTabView()
                    .transition(.opacity)
            } else {
                PhoneAuthView()
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: session.isAuthorized)
        .task { await session.restore() }
    }
}

/// Пять разделов: знакомства, лайки, чаты, профиль, настройки.
struct MainTabView: View {
    @Environment(Session.self) private var session

    var body: some View {
        @Bindable var session = session
        TabView(selection: $session.selectedTab) {
            DiscoveryView()
                .tabItem { Label("Знакомства", systemImage: "flame.fill") }
                .tag(0)
            LikesView()
                .tabItem { Label("Симпатии", systemImage: "heart.fill") }
                .badge(session.incomingLikeCount)
                .tag(1)
            ChatsListView()
                .tabItem { Label("Чаты", systemImage: "bubble.left.and.bubble.right.fill") }
                .badge(session.unreadCount)
                .tag(2)
            ProfileView()
                .tabItem { Label("Профиль", systemImage: "person.crop.circle.fill") }
                .tag(3)
            SettingsView()
                .tabItem { Label("Настройки", systemImage: "gearshape.fill") }
                .tag(4)
        }
        .tint(Theme.Color.accent)
    }
}
