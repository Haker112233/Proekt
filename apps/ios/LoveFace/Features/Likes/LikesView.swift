import SwiftUI

/// Лайки: входящие / исходящие / взаимные (3 вкладки ТЗ).
/// Входящие с действиями: открыть, ответный лайк, отклонить, пожаловаться.
struct LikesView: View {
    enum Tab: String, CaseIterable { case incoming = "Входящие", outgoing = "Исходящие", mutual = "Взаимные" }
    @StateObject private var model = LikesViewModel()
    @State private var tab: Tab = .incoming

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("", selection: $tab) {
                    ForEach(Tab.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .padding(Theme.Spacing.md)

                content
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Лайки")
            .task { await model.load(tab: tab) }
            .onChange(of: tab) { _, newValue in Task { await model.load(tab: newValue) } }
            .refreshable { await model.load(tab: tab) }
        }
    }

    @ViewBuilder private var content: some View {
        if model.isLoading {
            ProgressView().tint(Theme.Color.accent).frame(maxHeight: .infinity)
        } else if let error = model.error {
            EmptyStateView(icon: "wifi.exclamationmark", title: "Ошибка", message: error, actionTitle: "Повторить") {
                Task { await model.load(tab: tab) }
            }
        } else if model.items.isEmpty {
            EmptyStateView(icon: "heart", title: "Пусто",
                           message: tab == .incoming ? "Пока никто не проявил интерес. Заполните анкету и листайте ленту." : "Здесь появятся ваши лайки.",
                           actionTitle: nil, action: nil)
        } else {
            List {
                ForEach(model.items) { item in
                    HStack(spacing: Theme.Spacing.md) {
                        AuthorizedAvatar(photoId: item.mainPhotoId, name: item.displayName ?? "?", size: 56)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 4) {
                                Text(item.displayName ?? "Профиль").font(Theme.Font.headline)
                                if item.isVerified == true {
                                    Image(systemName: "checkmark.seal.fill").foregroundStyle(Theme.Color.success).font(.caption)
                                }
                            }
                            Text(item.age.map { "\($0) лет" } ?? "").font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                        }
                        Spacer()
                        if tab == .incoming, let profileId = item.profileId {
                            Button {
                                Task { await model.respond(.like, profileId: profileId) }
                            } label: { Image(systemName: "heart.fill").foregroundStyle(Theme.Color.accent) }
                                .accessibilityLabel("Ответный лайк")
                            Button {
                                Task { await model.respond(.decline, likeId: item.likeId) }
                            } label: { Image(systemName: "xmark").foregroundStyle(Theme.Color.textSecondary) }
                                .accessibilityLabel("Отклонить лайк")
                        }
                    }
                    .listRowBackground(Theme.Color.surface)
                }
            }
            .scrollContentBackground(.hidden)
        }
    }
}

@MainActor
final class LikesViewModel: ObservableObject {
    enum Respond { case like, decline }
    @Published private(set) var items: [LikeItem] = []
    @Published private(set) var isLoading = false
    @Published private(set) var error: String?

    func load(tab: LikesView.Tab) async {
        isLoading = true; error = nil
        let path: String
        switch tab {
        case .incoming: path = "/likes/incoming"
        case .outgoing: path = "/likes/outgoing"
        case .mutual: path = "/likes/mutual"
        }
        do {
            struct Page: Decodable { let items: [LikeItem] }
            let page: Page = try await APIClient.shared.get(path)
            items = page.items
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription
        }
        isLoading = false
    }

    /// Ответный лайк — по профилю; отклонение — по likeId (контракт backend).
    func respond(_ action: Respond, profileId: String? = nil, likeId: String? = nil) async {
        switch action {
        case .like:
            guard let profileId else { return }
            _ = try? await APIClient.shared.post("/likes", body: LikeDTO(targetProfileId: profileId)) as LikeResult
        case .decline:
            guard let likeId else { return }
            struct DeclineDTO: Encodable { let likeId: String }
            struct Declined: Decodable { let declined: Bool? }
            _ = try? await APIClient.shared.post("/likes/decline", body: DeclineDTO(likeId: likeId)) as Declined
        }
        items.removeAll { $0.likeId == likeId || $0.profileId == profileId }
    }
}
