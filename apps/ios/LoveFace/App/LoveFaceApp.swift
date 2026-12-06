import SwiftUI

@main
struct LoveFaceApp: App {
    @StateObject private var session = SessionStore()
    @StateObject private var realtime = RealtimeClient.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(session)
                .environmentObject(realtime)
                .preferredColorScheme(.dark)
                .tint(Theme.Color.accent)
        }
    }
}

/// Корневой маршрут: онбординг (нет профиля) → вкладки.
struct RootView: View {
    @EnvironmentObject var session: SessionStore

    var body: some View {
        ZStack {
            Theme.Color.background.ignoresSafeArea()
            switch session.stage {
            case .loading:
                ProgressView().tint(Theme.Color.accent)
            case .unauthenticated:
                OnboardingFlowView()
            case .authenticated:
                MainTabView()
            }
        }
        .task { await session.restore() }
    }
}

/// Пять разделов ТЗ: знакомства, лайки, чаты, профиль, настройки.
struct MainTabView: View {
    @EnvironmentObject var session: SessionStore
    @State private var selection: Int = 0

    var body: some View {
        TabView(selection: $selection) {
            DiscoveryView()
                .tabItem { Label("Знакомства", systemImage: "flame.fill") }
                .tag(0)
            LikesView()
                .tabItem { Label("Лайки", systemImage: "heart.fill") }
                .tag(1)
            ChatsListView()
                .tabItem { Label("Чаты", systemImage: "bubble.left.and.bubble.right.fill") }
                .tag(2)
            ProfileView()
                .tabItem { Label("Профиль", systemImage: "person.crop.circle.fill") }
                .tag(3)
            SettingsView()
                .tabItem { Label("Настройки", systemImage: "gearshape.fill") }
                .tag(4)
        }
        .tint(Theme.Color.accent)
        .background(Theme.Color.background)
    }
}
