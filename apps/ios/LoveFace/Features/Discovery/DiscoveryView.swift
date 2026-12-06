import SwiftUI

/// Лента знакомств: карточки с фото и свайпами, кнопки «пропустить / суперлайк / лайк».
/// Фишки: нажатие на фото листает снимки, индикаторы страниц, мэтч-экран.
struct DiscoveryView: View {
    @Environment(Session.self) private var session

    @State private var cards: [Person] = []
    @State private var drag: CGSize = .zero
    @State private var isDragging = false
    @State private var lastMatch: Person?
    @State private var showFilters = false
    @State private var showMatch = false
    @State private var showOnboarding = false
    @State private var refreshID = UUID()
    @State private var outreachPerson: Person?

    private var store: LocalStore { .shared }

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.Color.background.ignoresSafeArea()

                if session.profile == nil {
                    EmptyStateView(
                        symbol: "person.crop.circle.badge.plus",
                        title: "Заполните анкету",
                        message: "Чтобы вас показывали другим, нужны имя, город, фото и пара слов о себе.",
                        actionTitle: "Заполнить анкету"
                    ) { showOnboarding = true }
                } else if cards.isEmpty {
                    EmptyStateView(
                        symbol: "mappin.slash",
                        title: "Анкеты закончились",
                        message: "В выбранном радиусе больше никого нет. Расширьте фильтры или вернитесь позже.",
                        actionTitle: "Изменить фильтры"
                    ) { showFilters = true }
                } else {
                    VStack(spacing: 0) {
                        if AdminSettings.apiBaseURL.isEmpty && AdminSettings.samplesEnabled {
                            Label("Сервер ещё не подключён: в ленте показаны образцы анкет. Подключение — в админ-панели (5 тапов по «О приложении»).",
                                  systemImage: "info.circle")
                                .font(Theme.Font.caption2)
                                .foregroundStyle(Theme.Color.textSecondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, Theme.Spacing.md)
                                .padding(.vertical, Theme.Spacing.xs)
                        }
                        cardStack
                        bottomActions
                    }
                }
            }
            .navigationTitle("Знакомства")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { showFilters = true } label: {
                        Image(systemName: "slider.horizontal.3")
                            .foregroundStyle(Theme.Color.textPrimary)
                    }
                    .accessibilityLabel("Фильтры")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { MatchesView() } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "heart.circle.fill")
                            if session.matchCount > 0 {
                                Text("\(session.matchCount)").font(Theme.Font.captionBold)
                            }
                        }
                        .foregroundStyle(Theme.Color.accent)
                    }
                    .accessibilityLabel("Совпадения")
                }
            }
            .onAppear(perform: reload)
            .onChange(of: session.profile?.isCompleteForFeed) { _, _ in reload() }
            .sheet(isPresented: $showFilters) { FeedFiltersSheet(onApply: reload) }
            .sheet(item: $outreachPerson) { person in
                OutreachSheet(person: person) { text in
                    if store.sendOutreach(text, to: person) {
                        session.refreshCounts()
                        session.showToast("Сообщение отправлено — чат откроется после ответа")
                        cards = store.feed
                    }
                    outreachPerson = nil
                }
            }
            .sheet(isPresented: $showOnboarding) {
                if let profile = session.profile {
                    OnboardingFlowView(profile: profile)
                }
            }
            .overlay(alignment: .top) {
                if let person = lastMatch {
                    MatchCard(person: person,
                              onChat: {
                                  if let chat = LocalStore.shared.chats.first(where: { $0.person.id == person.id }) {
                                      session.selectTab(2)
                                      session.openChatID = chat.id
                                  }
                                  lastMatch = nil
                              },
                              onContinue: { lastMatch = nil })
                        .padding(.top, Theme.Spacing.xs)
                        .transition(.move(edge: .top).combined(with: .opacity))
                        .zIndex(10)
                }
            }
            .animation(.spring(response: 0.4, dampingFraction: 0.8), value: lastMatch?.id)
        }
    }

    // MARK: Стопка карточек

    private var cardStack: some View {
        GeometryReader { proxy in
            ZStack {
                ForEach(Array(cards.prefix(3).enumerated().reversed()), id: \.element.id) { index, person in
                    let isTop = index == 0
                    PersonCard(person: person)
                        .scaleEffect(isTop ? 1 : 1 - CGFloat(index) * 0.05)
                        .offset(y: isTop ? 0 : CGFloat(index) * 12)
                        .offset(x: isTop ? drag.width : 0, y: isTop ? drag.height * 0.15 : 0)
                        .rotationEffect(.degrees(isTop ? Double(drag.width / 22) : 0))
                        .overlay(alignment: .top) {
                            if isTop {
                                SwipeStamp(decision: stamp(for: drag.width), opacity: min(abs(drag.width) / 120, 1))
                                    .padding(.top, 40)
                            }
                        }
                        .gesture(isTop ? dragGesture(width: proxy.size.width) : nil)
                        .animation(.spring(response: 0.32, dampingFraction: 0.76), value: drag)
                        .zIndex(Double(3 - index))
                }
            }
            .padding(.horizontal, Theme.Spacing.md)
            .padding(.top, Theme.Spacing.xs)
        }
        .padding(.bottom, 96)
    }

    private func stamp(for offset: CGFloat) -> LikeDecision? {
        if offset > 40 { return .like }
        if offset < -40 { return .skip }
        return nil
    }

    private func dragGesture(width: CGFloat) -> some Gesture {
        DragGesture()
            .onChanged { value in
                drag = value.translation
                isDragging = true
            }
            .onEnded { value in
                isDragging = false
                let threshold = width * 0.28
                if value.translation.width > threshold {
                    swipe(.like)
                } else if value.translation.width < -threshold {
                    swipe(.skip)
                } else {
                    withAnimation { drag = .zero }
                }
            }
    }

    // MARK: Кнопки

    /// Кнопки как в ВК: крестик слева, «Написать» по центру, сердце справа.
    private var bottomActions: some View {
        VStack {
            Spacer()
            HStack(spacing: Theme.Spacing.md) {
                circleButton(symbol: "xmark", color: Theme.Color.skip, size: 26) {
                    swipe(.skip)
                }
                .accessibilityLabel("Пропустить")

                Button {
                    if let person = cards.first {
                        outreachPerson = person
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "bubble.left.fill").font(.system(size: 15))
                        Text("Написать").font(Theme.Font.bodyStrong)
                    }
                    .foregroundStyle(Theme.Color.textPrimary)
                    .padding(.horizontal, Theme.Spacing.lg)
                    .frame(height: 52)
                    .background(Capsule().fill(Theme.Color.surfaceElevated))
                    .overlay(Capsule().stroke(Theme.Color.border, lineWidth: 1))
                }
                .accessibilityLabel("Написать первым")

                circleButton(symbol: "heart.fill", color: Theme.Color.accent, size: 26) {
                    swipe(.like)
                }
                .accessibilityLabel("Нравится")
            }
            .padding(.bottom, Theme.Spacing.md)
        }
    }

    private func circleButton(symbol: String, color: Color, size: CGFloat, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size, weight: .bold))
                .foregroundStyle(color)
                .frame(width: 56, height: 56)
                .background(Circle().fill(Theme.Color.surfaceElevated))
                .overlay(Circle().stroke(Theme.Color.border, lineWidth: 1))
                .shadow(color: .black.opacity(0.35), radius: 10, y: 6)
        }
    }

    // MARK: Действия

    private func reload() {
        cards = store.feed
        drag = .zero
    }

    private func swipe(_ decision: LikeDecision) {
        guard let person = cards.first else { return }
        let direction: CGFloat = decision == .skip ? -1 : 1
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
            drag = CGSize(width: direction * 700, height: 40)
        }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 220_000_000)
            let willMatch = decision != .skip && store.willMatch(person)
            store.decide(person, decision)
            cards.removeFirst()
            drag = .zero
            if willMatch {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                lastMatch = person
            }
            if cards.count <= 2 { cards = store.feed }
        }
    }
}

// MARK: - Карточка человека

struct PersonCard: View {
    let person: Person
    @State private var photoIndex = 0
    @State private var showDetails = false

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            photos
            Theme.Color.photoScrim
            info
        }
        .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.xl, style: .continuous)
                .stroke(Theme.Color.border.opacity(0.6), lineWidth: 1)
        )
        .sheet(isPresented: $showDetails) { PersonDetailsSheet(person: person) }
    }

    private var photos: some View {
        GeometryReader { proxy in
            ZStack(alignment: .top) {
                ProfilePhoto(photoID: person.photoIDs[safe: photoIndex])
                    .frame(width: proxy.size.width, height: proxy.size.height)
                    .clipped()

                if person.photoIDs.count > 1 {
                    HStack(spacing: 4) {
                        ForEach(person.photoIDs.indices, id: \.self) { index in
                            Capsule()
                                .fill(index == photoIndex ? .white : .white.opacity(0.35))
                                .frame(height: 3)
                        }
                    }
                    .padding(.horizontal, Theme.Spacing.sm)
                    .padding(.top, Theme.Spacing.xs)

                    HStack(spacing: 0) {
                        Color.clear.contentShape(Rectangle()).onTapGesture { previous() }
                        Color.clear.contentShape(Rectangle()).onTapGesture { next() }
                    }
                }

                if person.isVerified {
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark.seal.fill")
                        Text("Проверен")
                    }
                    .font(Theme.Font.caption2)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(Theme.Color.star.opacity(0.9)))
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding(Theme.Spacing.md)
                }
            }
        }
    }

    private var info: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Theme.Spacing.xs) {
                Text("\(person.displayName), \(person.age)")
                    .font(Theme.Font.title)
                    .foregroundStyle(.white)
                if person.isOnline {
                    Circle().fill(Theme.Color.success).frame(width: 8, height: 8)
                }
                Spacer()
                Button {
                    showDetails = true
                } label: {
                    Image(systemName: "info.circle.fill")
                        .font(.system(size: 26))
                        .foregroundStyle(.white.opacity(0.9))
                }
                .accessibilityLabel("Подробнее")
            }

            HStack(spacing: 6) {
                Image(systemName: "mappin.and.ellipse")
                Text(person.city)
                if let distance = person.distanceKm {
                    Text("·").foregroundStyle(.white.opacity(0.5))
                    Text("\(distance) км")
                }
                if !person.job.isEmpty {
                    Text("·").foregroundStyle(.white.opacity(0.5))
                    Text(person.job).lineLimit(1)
                }
            }
            .font(Theme.Font.caption)
            .foregroundStyle(.white.opacity(0.85))

            if !person.bio.isEmpty {
                Text(person.bio)
                    .font(Theme.Font.body)
                    .foregroundStyle(.white.opacity(0.95))
                    .lineLimit(3)
                    .padding(.top, 2)
            }

            if !person.interests.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(person.interests.prefix(5)) { interest in
                            Text(interest.title)
                                .font(Theme.Font.caption2)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(Capsule().fill(.white.opacity(0.18)))
                        }
                    }
                }
                .padding(.top, 2)
            }
        }
        .padding(Theme.Spacing.md)
        .padding(.bottom, Theme.Spacing.xs)
    }

    private func next() {
        guard !person.photoIDs.isEmpty else { return }
        photoIndex = (photoIndex + 1) % person.photoIDs.count
    }

    private func previous() {
        guard !person.photoIDs.isEmpty else { return }
        photoIndex = (photoIndex - 1 + person.photoIDs.count) % person.photoIDs.count
    }
}

/// Штамп «Нравится / Пропустить» при перетаскивании.
struct SwipeStamp: View {
    let decision: LikeDecision?
    let opacity: Double

    var body: some View {
        if let decision {
            Text(decision == .skip ? "ПРОПУСТИТЬ" : "НРАВИТСЯ")
                .font(.system(size: 30, weight: .heavy, design: .rounded))
                .foregroundStyle(decision == .skip ? Theme.Color.skip : Theme.Color.like)
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(decision == .skip ? Theme.Color.skip : Theme.Color.like, lineWidth: 3)
                )
                .rotationEffect(.degrees(-12))
                .opacity(opacity)
        }
    }
}

// MARK: - Полная анкета

struct PersonDetailsSheet: View {
    let person: Person
    /// Показать кнопки «Пропустить / Нравится» (напр. из вкладки «Симпатии»).
    var showActions = false
    /// Коллбэк решения — вызывается перед закрытием.
    var onDecision: ((LikeDecision) -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(Session.self) private var session
    @State private var showReport = false
    @State private var reported = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                    TabView {
                        ForEach(person.photoIDs, id: \.self) { id in
                            ProfilePhoto(photoID: id)
                                .frame(height: 420)
                                .clipped()
                        }
                    }
                    .tabViewStyle(.page)
                    .frame(height: 420)
                    .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.xl))

                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        HStack(spacing: 8) {
                            Text("\(person.displayName), \(person.age)").font(Theme.Font.title)
                            if person.isVerified {
                                Image(systemName: "checkmark.seal.fill").foregroundStyle(Theme.Color.star)
                            }
                        }
                        Text([person.city, person.job].filter { !$0.isEmpty }.joined(separator: " · "))
                            .foregroundStyle(Theme.Color.textSecondary)
                            .font(Theme.Font.body)

                        if !person.bio.isEmpty {
                            Text(person.bio)
                                .font(Theme.Font.body)
                                .foregroundStyle(Theme.Color.textPrimary)
                                .padding(.top, Theme.Spacing.xs)
                        }

                        if !person.goals.isEmpty {
                            detailRow("Ищу", person.goals.map(\.title).joined(separator: ", "))
                        }
                        if !person.education.isEmpty { detailRow("Образование", person.education) }
                        if let height = person.height { detailRow("Рост", "\(height) см") }

                        if !person.interests.isEmpty {
                            SectionTitle(text: "Интересы").padding(.top, Theme.Spacing.xs)
                            FlowLayout(spacing: 6) {
                                ForEach(person.interests) { interest in
                                    Text(interest.title)
                                        .font(Theme.Font.captionBold)
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 7)
                                        .background(Capsule().fill(Theme.Color.surfaceElevated))
                                }
                            }
                        }
                    }
                    .padding(.horizontal, Theme.Spacing.lg)

                    if showActions {
                        HStack(spacing: Theme.Spacing.sm) {
                            Button {
                                onDecision?(.skip)
                                dismiss()
                            } label: {
                                Label("Пропустить", systemImage: "xmark")
                            }
                            .buttonStyle(SecondaryButtonStyle())
                            Button {
                                onDecision?(.like)
                                dismiss()
                            } label: {
                                Label("Нравится", systemImage: "heart.fill")
                            }
                            .buttonStyle(CompactPrimaryButtonStyle())
                        }
                        .padding(.horizontal, Theme.Spacing.lg)
                    }

                    Button {
                        showReport = true
                    } label: {
                        Label("Пожаловаться на анкету", systemImage: "exclamationmark.bubble")
                            .font(Theme.Font.caption)
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                    .padding(.horizontal, Theme.Spacing.lg)
                    .padding(.bottom, Theme.Spacing.xl)
                }
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Закрыть") { dismiss() }
                }
            }
            .confirmationDialog("Что не так с анкетой?", isPresented: $showReport, titleVisibility: .visible) {
                ForEach(ReportReason.allCases) { reason in
                    Button(reason.title) {
                        LocalStore.shared.report(person: person, reason: reason.rawValue)
                        reported = true
                        dismiss()
                    }
                }
                Button("Отмена", role: .cancel) {}
            }
        }
        .preferredColorScheme(.dark)
    }

    private func detailRow(_ title: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: Theme.Spacing.sm) {
            Text(title)
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
                .frame(width: 100, alignment: .leading)
            Text(value)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textPrimary)
        }
    }
}

enum ReportReason: String, CaseIterable, Identifiable {
    case spam, fake, nudity, minor, abuse, other
    var id: String { rawValue }
    var title: String {
        switch self {
        case .spam: return "Спам или реклама"
        case .fake: return "Фейковая анкета / чужие фото"
        case .nudity: return "Неприемлемые материалы"
        case .minor: return "Несовершеннолетний"
        case .abuse: return "Оскорбления или угрозы"
        case .other: return "Другое"
        }
    }
}

// MARK: - Фильтры ленты

/// Фильтры подбора: кого показывать, город и радиус (1…10 000 км).
struct FeedFiltersSheet: View {
    var onApply: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(Session.self) private var session

    @State private var showCity = false
    @State private var radius: Double = 50
    @State private var onlyMyCity = false

    private let presets: [Int] = [1, 5, 10, 25, 50, 100, 200, 500, 1000, 10000]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                    // Кого показывать
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        SectionTitle(text: "Кого показывать")
                        FlowLayout(spacing: Theme.Spacing.xs) {
                            ForEach(GenderPreference.allCases) { preference in
                                ChipView(title: preference.title,
                                         isSelected: session.profile?.seek == preference) {
                                    session.updateProfile { $0.seek = preference }
                                }
                            }
                        }
                    }

                    // Город
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        SectionTitle(text: "Город")
                        Button { showCity = true } label: {
                            HStack {
                                Image(systemName: "mappin.and.ellipse").foregroundStyle(Theme.Color.accentSoft)
                                Text(session.profile?.city.isEmpty == false ? (session.profile?.city ?? "") : "Указать город")
                                    .foregroundStyle(session.profile?.city.isEmpty == false
                                                     ? Theme.Color.textPrimary : Theme.Color.textSecondary)
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(Theme.Color.textSecondary)
                            }
                            .font(Theme.Font.body)
                            .padding(Theme.Spacing.md)
                            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                        }
                        .buttonStyle(.plain)
                    }

                    // Радиус
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        HStack {
                            SectionTitle(text: "Радиус поиска")
                            Spacer()
                            Text(onlyMyCity ? "только мой город" : "\(Int(radius)) км")
                                .font(Theme.Font.captionBold)
                                .foregroundStyle(Theme.Color.accent)
                        }

                        Toggle(isOn: $onlyMyCity) {
                            Text("Искать только в моём городе")
                                .font(Theme.Font.body)
                        }
                        .tint(Theme.Color.accent)

                        if !onlyMyCity {
                            Slider(value: $radius, in: 1...10_000)
                                .tint(Theme.Color.accent)
                            FlowLayout(spacing: 6) {
                                ForEach(presets, id: \.self) { value in
                                    ChipView(title: value == 10_000 ? "Вся страна" : "\(value) км",
                                             isSelected: Int(radius) == value) {
                                        radius = Double(value)
                                    }
                                }
                            }
                            Text("Анкет за пределами радиуса: \(LocalStore.shared.hiddenByRadiusCount)")
                                .font(Theme.Font.caption2)
                                .foregroundStyle(Theme.Color.textSecondary)
                        }
                    }

                    Text("Расстояние считается приблизительно по городу. Точные координаты другим не видны.")
                        .font(Theme.Font.caption)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
                .padding(Theme.Spacing.lg)
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Фильтры")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Готово") {
                        session.updateProfile { profile in
                            profile.searchRadiusKm = Int(radius)
                            profile.searchOnlyMyCity = onlyMyCity
                        }
                        onApply()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .sheet(isPresented: $showCity) {
                CitySearchSheet(city: Binding(
                    get: { session.profile?.city ?? "" },
                    set: { value in session.updateProfile { $0.city = value } }
                ))
            }
            .onAppear {
                if let profile = session.profile {
                    radius = Double(profile.searchRadiusKm)
                    onlyMyCity = profile.searchOnlyMyCity
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}

extension Collection {
    subscript(safe index: Index) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}

/// «Написать первым»: одно сообщение человеку, с которым нет мэтча.
/// Если ответит взаимностью — откроется чат.
struct OutreachSheet: View {
    let person: Person
    var onSend: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var text = ""

    private var suggestions: [String] {
        var items: [String] = []
        if let interest = person.interests.first {
            items.append("Привет! Тоже люблю «\(interest.title)» — расскажи, что тебе нравится больше всего?")
        }
        items.append("Привет, \(person.displayName)! Как проходит день?")
        if !person.city.isEmpty {
            items.append("Ты из \(person.city)? Я тоже рядом.")
        }
        return items
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                HStack(spacing: Theme.Spacing.sm) {
                    AvatarView(photoID: person.mainPhotoID, name: person.displayName, size: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(person.displayName), \(person.age)").font(Theme.Font.headline)
                        Text("Одно сообщение. Чат откроется, если ответит взаимностью.")
                            .font(Theme.Font.caption2)
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                }

                TextField("Напишите сообщение…", text: $text, axis: .vertical)
                    .lineLimit(3...6)
                    .font(Theme.Font.body)
                    .padding(Theme.Spacing.md)
                    .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                    .onChange(of: text) { _, value in
                        if value.count > 300 { text = String(value.prefix(300)) }
                    }

                SectionTitle(text: "Подсказки")
                VStack(spacing: Theme.Spacing.xs) {
                    ForEach(suggestions, id: \.self) { item in
                        Button {
                            text = item
                        } label: {
                            Text(item)
                                .font(Theme.Font.caption)
                                .foregroundStyle(Theme.Color.textSecondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(Theme.Spacing.sm)
                                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
                        }
                        .buttonStyle(.plain)
                    }
                }

                Spacer()

                Button("Отправить") {
                    onSend(text)
                    dismiss()
                }
                .buttonStyle(CompactPrimaryButtonStyle(enabled: !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(Theme.Spacing.lg)
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Написать первым")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Закрыть") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}
