import SwiftUI

/// Лента знакомств: карточка, свайп влево/вправо, кнопки, фильтры, пропущенные.
/// Все действия идут в реальный API: POST /likes, POST /discovery/skip, GET /discovery/feed.
struct DiscoveryView: View {
    @StateObject private var model = DiscoveryViewModel()

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.Color.background.ignoresSafeArea()
                content
            }
            .navigationTitle("Знакомства")
            .toolbarColorScheme(.dark, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { model.restoreSkipped() } label: { Image(systemName: "arrow.uturn.backward.circle") }
                        .accessibilityLabel("Вернуть пропущенных")
                }
            }
            .task { await model.loadIfNeeded() }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ProgressView().tint(Theme.Color.accent)
        case .empty:
            EmptyStateView(icon: "sparkles", title: "Пока никого рядом",
                           message: model.emptyMessage,
                           actionTitle: "Обновить", action: { Task { await model.reload() } })
        case .offline(let message):
            EmptyStateView(icon: "wifi.exclamationmark", title: "Нет соединения",
                           message: message, actionTitle: "Повторить", action: { Task { await model.reload() } })
        case .loaded:
            cardStack
        }
    }

    private var cardStack: some View {
        VStack(spacing: Theme.Spacing.md) {
            if let notice = model.notice {
                Text(notice)
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
                    .padding(.horizontal, Theme.Spacing.md)
            }
            ZStack {
                ForEach(model.cards.suffix(2).reversed()) { card in
                    ProfileCardView(card: card) { direction in
                        // ProfileCardView.SwipeDirection -> DiscoveryViewModel.Swipe
                        let mapped: DiscoveryViewModel.Swipe = (direction == .like) ? .like : .skip
                        Task { await model.swipe(mapped) }
                    }
                    .padding(.horizontal, Theme.Spacing.md)
                    .transition(.asymmetric(insertion: .scale(scale: 0.94), removal: .move(edge: .leading).combined(with: .opacity)))
                }
            }
            .animation(.spring(response: 0.35, dampingFraction: 0.8), value: model.cards.count)

            actionButtons
        }
        .padding(.bottom, Theme.Spacing.md)
    }

    private var actionButtons: some View {
        HStack(spacing: Theme.Spacing.lg) {
            CircleActionButton(icon: "xmark", color: Theme.Color.textSecondary, label: "Пропустить") {
                Task { await model.swipe(.skip) }
            }
            CircleActionButton(icon: "paperplane.fill", color: Theme.Color.warning, label: "Лайк со сообщением") {
                model.showIntroComposer = true
            }
            CircleActionButton(icon: "heart.fill", color: Theme.Color.accent, label: "Лайк") {
                Task { await model.swipe(.like) }
            }
        }
        .sheet(isPresented: $model.showIntroComposer) {
            IntroComposerView { text in
                Task { await model.swipe(.likeWithIntro(text)) }
            }
        }
    }
}

/// Кнопка-круг с обязательной подписью доступности (44pt минимум).
struct CircleActionButton: View {
    let icon: String
    let color: Color
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(color)
                .frame(width: 56, height: 56)
                .background(Circle().fill(Theme.Color.surfaceElevated))
                .overlay(Circle().stroke(Theme.Color.border, lineWidth: 1))
        }
        .accessibilityLabel(label)
    }
}

/// Карточка кандидата. Свайп влево — пропуск, вправо — лайк.
struct ProfileCardView: View {
    let card: FeedCard
    let onSwipe: (SwipeDirection) -> Void
    @State private var offset: CGSize = .zero

    enum SwipeDirection { case like, skip }

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                photoLayer
                LinearGradient(colors: [.clear, Theme.Color.background.opacity(0.95)], startPoint: .center, endPoint: .bottom)
                infoLayer
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.lg))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.lg).stroke(Theme.Color.border, lineWidth: 1))
            .overlay(alignment: .topLeading) { badge("НРАВИТСЯ", color: Theme.Color.accent).opacity(offset.width > 40 ? 1 : 0).padding() }
            .overlay(alignment: .topTrailing) { badge("ПРОПУСТИТЬ", color: Theme.Color.textSecondary).opacity(offset.width < -40 ? 1 : 0).padding() }
            .offset(x: offset.width, y: offset.height * 0.05)
            .rotationEffect(.degrees(Double(offset.width / geo.size.width) * 8))
            .gesture(
                DragGesture()
                    .onChanged { offset = $0.translation }
                    .onEnded { value in
                        if value.translation.width > 110 { onSwipe(.like); offset = .zero }
                        else if value.translation.width < -110 { onSwipe(.skip); offset = .zero }
                        else { withAnimation(.spring()) { offset = .zero } }
                    }
            )
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Анкета \(card.displayName), \(card.age.map { "\($0) лет" } ?? ""), \(card.cityName ?? "")")
        }
    }

    private var photoLayer: some View {
        ZStack {
            Theme.Color.surface
            if let id = card.mainPhotoId, let url = MediaURL.photo(id) {
                AuthorizedAsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    initialsPlaceholder
                }
            } else {
                initialsPlaceholder
            }
        }
    }

    private var initialsPlaceholder: some View {
        Text(String(card.displayName.prefix(1)))
            .font(.system(size: 96, weight: .bold))
            .foregroundStyle(Theme.Color.textSecondary.opacity(0.5))
    }

    private var infoLayer: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            HStack(spacing: Theme.Spacing.xs) {
                Text("\(card.displayName), \(card.age ?? 0)").font(Theme.Font.title).foregroundStyle(Theme.Color.textPrimary)
                if card.isVerified == true {
                    Image(systemName: "checkmark.seal.fill").foregroundStyle(Theme.Color.success)
                        .accessibilityLabel("Профиль подтверждён")
                }
                if card.isOnline == true {
                    Circle().fill(Theme.Color.success).frame(width: 10, height: 10)
                        .accessibilityLabel("Онлайн")
                }
            }
            HStack(spacing: Theme.Spacing.xs) {
                if let city = card.cityName { label(icon: "mappin", text: city) }
                if let distance = card.distanceKm { label(icon: "location", text: "\(distance) км") }
            }
            if let bio = card.bio, !bio.isEmpty {
                Text(bio).font(Theme.Font.body).foregroundStyle(Theme.Color.textSecondary).lineLimit(2)
            }
            if let interests = card.interests, !interests.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Theme.Spacing.xs) {
                        ForEach(interests.prefix(6), id: \.self) { chip($0) }
                    }
                }
            }
        }
        .padding(Theme.Spacing.md)
    }

    private func label(icon: String, text: String) -> some View {
        HStack(spacing: 2) {
            Image(systemName: icon).font(.system(size: 12))
            Text(text).font(Theme.Font.caption)
        }
        .foregroundStyle(Theme.Color.textSecondary)
    }

    private func chip(_ text: String) -> some View {
        Text(text)
            .font(Theme.Font.caption)
            .foregroundStyle(Theme.Color.textPrimary)
            .padding(.horizontal, Theme.Spacing.sm)
            .padding(.vertical, Theme.Spacing.xxs)
            .background(Capsule().fill(Theme.Color.surfaceElevated))
    }

    private func badge(_ text: String, color: Color) -> some View {
        Text(text)
            .font(.system(size: 20, weight: .black))
            .foregroundStyle(color)
            .padding(.horizontal, Theme.Spacing.sm)
            .padding(.vertical, Theme.Spacing.xxs)
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.sm).stroke(color, lineWidth: 3))
            .rotationEffect(.degrees(-12))
    }
}

/// Композер вступительного сообщения (текст). Голос/видео — через multipart, следующий шаг.
struct IntroComposerView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    let onSend: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            Text("Вступительное сообщение").font(Theme.Font.title)
            Text("Одно сообщение до мэтча. Его нельзя отправить повторно, даже если лайк будет отменён.")
                .font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
            TextEditor(text: $text)
                .font(Theme.Font.body)
                .frame(minHeight: 120)
                .scrollContentBackground(.hidden)
                .padding(Theme.Spacing.xs)
                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
            HStack {
                Button("Отмена") { dismiss() }.buttonStyle(SecondaryButtonStyle())
                Button("Отправить") { onSend(text); dismiss() }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(Theme.Spacing.lg)
        .presentationDetents([.medium])
        .background(Theme.Color.background)
    }
}

// MARK: - ViewModel

@MainActor
final class DiscoveryViewModel: ObservableObject {
    enum State { case loading, loaded, empty, offline(String) }
    enum Swipe { case like, skip, likeWithIntro(String) }

    @Published private(set) var state: State = .loading
    @Published private(set) var cards: [FeedCard] = []
    @Published private(set) var notice: String?
    @Published private(set) var emptyMessage = "Попробуйте расширить фильтры или вернуться позже."
    @Published var showIntroComposer = false
    private var nextCursor: String?
    private var loaded = false

    func loadIfNeeded() async {
        guard !loaded else { return }
        loaded = true
        await reload()
    }

    func reload() async {
        state = .loading
        do {
            var query: [String: String] = ["limit": "10"]
            if let nextCursor { query["cursor"] = nextCursor }
            let page: FeedPage = try await APIClient.shared.get("/discovery/feed", query: query)
            nextCursor = page.nextCursor
            notice = page.notice
            cards = page.items
            state = cards.isEmpty ? .empty : .loaded
            if cards.isEmpty { emptyMessage = "Пока никого рядом. Вернитесь позже или измените фильтры." }
        } catch {
            state = .offline((error as? LocalizedError)?.errorDescription ?? "Ошибка сети")
        }
    }

    func swipe(_ direction: Swipe) async {
        guard let card = cards.last else { return }
        switch direction {
        case .like, .likeWithIntro:
            do {
                let result: LikeResult = try await APIClient.shared.post("/likes", body: LikeDTO(targetProfileId: card.profileId))
                if result.matched == true {
                    notice = "Это взаимно! Чат уже создан."
                }
            } catch {
                notice = (error as? LocalizedError)?.errorDescription
            }
            if case .likeWithIntro(let text) = direction, !text.isEmpty {
                // Вступительное: multipart POST /intro-messages; текст отправляется отдельным вызовом.
                await sendIntro(to: card.profileId, text: text)
            }
        case .skip:
            _ = try? await APIClient.shared.post("/discovery/skip", body: LikeDTO(targetProfileId: card.profileId)) as _NoData
        }
        withAnimation { _ = cards.popLast() }
        if cards.count <= 2 { await reload() }
    }

    private func sendIntro(to profileId: String, text: String) async {
        // multipart: сервер принимает поле text + idempotencyKey; шлём через URLSession напрямую.
        guard let url = URL(string: APIClient.defaultBaseURL.absoluteString + "/api/v1/intro-messages") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        let boundary = "----LoveFaceBoundary\(UUID().uuidString)"
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        if let token = TokenStore.shared.accessToken { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
        }
        field("targetProfileId", profileId)
        field("text", text)
        field("idempotencyKey", UUID().uuidString)
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)
        req.httpBody = body
        _ = try? await URLSession.shared.data(for: req)
    }

    func restoreSkipped() {
        Task {
            _ = try? await APIClient.shared.post("/discovery/skips/restore") as _NoData
            nextCursor = nil
            await reload()
        }
    }
}

/// AsyncImage с авторизацией (медиа закрыты токеном).
struct AuthorizedAsyncImage<Content: View, Placeholder: View>: View {
    let url: URL
    @ViewBuilder let content: (Image) -> Content
    @ViewBuilder let placeholder: () -> Placeholder
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                content(Image(uiImage: image))
            } else {
                placeholder()
            }
        }
        .task(id: url) {
            guard let token = TokenStore.shared.accessToken else { failed = true; return }
            var req = URLRequest(url: url)
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, http.statusCode < 400,
               let ui = UIImage(data: data) {
                image = ui
            } else {
                failed = true
            }
        }
    }
}
