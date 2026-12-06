import SwiftUI
import PhotosUI

/// Онбординг после подтверждения номера: 4 шага, анкету можно дозаполнить позже
/// в профиле. Логика — как в Tinder/Bumble: имя и возраст, пол и кого ищу,
/// фотографии, о себе и интересы.
struct OnboardingFlowView: View {
    @Environment(Session.self) private var session

    @State private var step = 0
    @State private var draft: UserProfile
    @State private var errors: [String: String] = [:]
    @State private var showRules = false

    private let totalSteps = 4

    init(profile: UserProfile) {
        _draft = State(initialValue: profile)
    }

    /// Дата рождения, которую пользователь реально не менял.
    /// (Засеяна как «25 лет назад» — показываем, но требует подтверждения.)
    @State private var birthDateTouched = false

    var body: some View {
        VStack(spacing: 0) {
            progressBar
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                    switch step {
                    case 0: nameStep
                    case 1: identityStep
                    case 2: photosStep
                    default: aboutStep
                    }
                }
                .padding(Theme.Spacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)

            navigation
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .dismissKeyboardOnTap()
        .sheet(isPresented: $showRules) { RulesSheet() }
    }

    // MARK: Прогресс

    private var progressBar: some View {
        VStack(spacing: Theme.Spacing.xs) {
            HStack(spacing: 6) {
                ForEach(0..<totalSteps, id: \.self) { index in
                    Capsule()
                        .fill(index <= step ? Theme.Color.accent : Theme.Color.surfaceElevated)
                        .frame(height: 4)
                }
            }
            HStack {
                Text("Шаг \(step + 1) из \(totalSteps)")
                Spacer()
                if step > 0 {
                    Button("Пропустить") { finish() }
                        .foregroundStyle(Theme.Color.textSecondary)
                }
            }
            .font(Theme.Font.caption)
            .foregroundStyle(Theme.Color.textSecondary)
        }
        .padding(Theme.Spacing.md)
    }

    // MARK: Шаг 1 — имя и дата рождения

    private var nameStep: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            stepHeader("Как вас зовут?", "Имя и дата рождения — то, что видят другие в анкете.")

            LabeledField(title: "Имя", placeholder: "Анна", text: $draft.displayName,
                         contentType: .givenName, errorText: errors["name"])

            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                SectionTitle(text: "Дата рождения")
                DatePicker("", selection: $draft.birthDate, in: minimumBirthDate...maximumBirthDate, displayedComponents: .date)
                    .datePickerStyle(.wheel)
                    .onChange(of: draft.birthDate) { _, _ in birthDateTouched = true }
                    .labelsHidden()
                    .frame(maxWidth: .infinity)
                    .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                if let error = errors["birthDate"] {
                    Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
                } else {
                    Text("Возраст: \(draft.age). Редактировать дату рождения можно раз в 30 дней — так требуют правила магазинов.")
                        .font(Theme.Font.caption)
                        .foregroundStyle(Theme.Color.textSecondary)
                }
            }
        }
    }

    // MARK: Шаг 2 — пол и кого ищу

    private var identityStep: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
            stepHeader("Кто вы и кого ищете?", "Это влияет только на подбор анкет и нигде не публикуется.")

            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                SectionTitle(text: "Я")
                HStack(spacing: Theme.Spacing.xs) {
                    ForEach(Gender.allCases) { gender in
                        ChipView(title: gender.title, isSelected: draft.gender == gender) {
                            draft.gender = gender
                        }
                    }
                }
            }

            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                SectionTitle(text: "Показывать")
                HStack(spacing: Theme.Spacing.xs) {
                    ForEach(GenderPreference.allCases) { pref in
                        ChipView(title: pref.title, isSelected: draft.seek == pref) {
                            draft.seek = pref
                        }
                    }
                }
            }

            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                SectionTitle(text: "Цель знакомств")
                FlowLayout(spacing: Theme.Spacing.xs) {
                    ForEach(RelationshipGoal.allCases) { goal in
                        ChipView(title: goal.title, isSelected: draft.goals.contains(goal)) {
                            toggle(goal, in: &draft.goals)
                        }
                    }
                }
            }
        }
    }

    // MARK: Шаг 3 — фото

    private var photosStep: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            stepHeader("Добавьте фотографии", "Первое фото — главное: его видят в ленте. Всего до 6.")
            PhotoEditor(photoIDs: $draft.photoIDs, maxPhotos: 6, errorText: errors["photos"])
        }
    }

    // MARK: Шаг 4 — о себе

    private var aboutStep: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
            stepHeader("Расскажите о себе", "Коротко — но так, чтобы зацепило.")

            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                SectionTitle(text: "Город")
                CityPicker(city: $draft.city)
                if let error = errors["city"] {
                    Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
                }
            }

            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                SectionTitle(text: "О себе")
                BioEditor(text: $draft.bio)
                if let error = errors["bio"] {
                    Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
                }
            }

            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                SectionTitle(text: "Работа")
                TextField("Дизайнер, врач, разработчик …", text: $draft.job)
                    .font(Theme.Font.body)
                    .padding(Theme.Spacing.md)
                    .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
            }

            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                SectionTitle(text: "Интересы")
                Text("Выбирайте все, что нравится — по ним проще начать разговор.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
                FlowLayout(spacing: Theme.Spacing.xs) {
                    ForEach(Interest.allCases) { interest in
                        ChipView(title: interest.title, isSelected: draft.interests.contains(interest)) {
                            toggle(interest, in: &draft.interests)
                        }
                    }
                }
            }

            Button {
                showRules = true
            } label: {
                Text("Правила и конфиденциальность")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.accentSoft)
            }
        }
    }

    // MARK: Навигация

    private var navigation: some View {
        HStack(spacing: Theme.Spacing.sm) {
            Spacer()
            if step > 0 {
                Button {
                    withAnimation { step -= 1 }
                } label: {
                    Text("Назад")
                }
                .buttonStyle(SecondaryButtonStyle(compact: true))
            }
            Button {
                next()
            } label: {
                Text(step == totalSteps - 1 ? "Готово" : "Далее")
            }
            .buttonStyle(CompactPrimaryButtonStyle())
        }
        .padding(.horizontal, Theme.Spacing.lg)
        .padding(.vertical, Theme.Spacing.sm)
        .background(Theme.Color.background)
    }

    private func stepHeader(_ title: String, _ subtitle: String) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Text(title).font(Theme.Font.title).foregroundStyle(Theme.Color.textPrimary)
            Text(subtitle)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Валидация и переходы

    private var minimumBirthDate: Date {
        Calendar.current.date(byAdding: .year, value: -100, to: Date()) ?? Date()
    }

    private var maximumBirthDate: Date {
        let minAge = AdminSettings.minimumAge
        return Calendar.current.date(byAdding: .year, value: -minAge, to: Date()) ?? Date()
    }

    private func next() {
        errors = validate(step)
        guard errors.isEmpty else { return }
        if step == totalSteps - 1 {
            finish()
        } else {
            withAnimation { step += 1 }
        }
    }

    private func validate(_ step: Int) -> [String: String] {
        var result: [String: String] = [:]
        switch step {
        case 0:
            if draft.displayName.trimmingCharacters(in: .whitespaces).count < 2 {
                result["name"] = "Введите имя (минимум 2 символа)"
            }
            if !birthDateTouched {
                result["birthDate"] = "Укажите дату рождения — прокрутите колесо"
            } else if draft.age < AdminSettings.minimumAge {
                result["birthDate"] = "Сервис только для 18+: проверьте дату рождения"
            }
        case 2:
            if draft.photoIDs.isEmpty { result["photos"] = "Добавьте хотя бы одно фото" }
        case 3:
            if draft.city.trimmingCharacters(in: .whitespaces).isEmpty { result["city"] = "Укажите город" }
            if draft.bio.trimmingCharacters(in: .whitespaces).count < 10 {
                result["bio"] = "Напишите о себе хотя бы пару слов (10+ символов)"
            }
        default:
            break
        }
        return result
    }

    private func finish() {
        // Имя обязательно даже при «Пропустить» — иначе анкета пустая.
        if draft.displayName.trimmingCharacters(in: .whitespaces).count < 2 {
            draft.displayName = "Пользователь"
        }
        if draft.age < AdminSettings.minimumAge {
            draft.birthDate = maximumBirthDate
        }
        session.completeOnboarding(draft)
    }

    private func toggle<T: Equatable>(_ value: T, in array: inout [T], limit: Int = 99) {
        if let index = array.firstIndex(of: value) {
            array.remove(at: index)
        } else if array.count < limit {
            array.append(value)
        }
    }
}

// MARK: - Фотографии

struct PhotoEditor: View {
    @Binding var photoIDs: [String]
    var maxPhotos = 6
    var errorText: String?

    @State private var pickerItems: [PhotosPickerItem] = []
    @State private var error: String?

    private let columns = [GridItem(.flexible(), spacing: Theme.Spacing.sm), GridItem(.flexible(), spacing: Theme.Spacing.sm)]

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            LazyVGrid(columns: columns, spacing: Theme.Spacing.sm) {
                ForEach(Array(photoIDs.enumerated()), id: \.offset) { index, id in
                    photoCell(id: id, index: index)
                }
                if photoIDs.count < maxPhotos {
                    PhotosPicker(
                        selection: $pickerItems,
                        maxSelectionCount: maxPhotos - photoIDs.count,
                        matching: .images
                    ) {
                        VStack(spacing: Theme.Spacing.xs) {
                            Image(systemName: "plus")
                                .font(.system(size: 26, weight: .light))
                            Text(photoIDs.isEmpty ? "Добавить фото" : "Ещё")
                                .font(Theme.Font.caption)
                        }
                        .foregroundStyle(Theme.Color.accentSoft)
                        .frame(maxWidth: .infinity)
                        .frame(height: 160)
                        .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surface))
                        .overlay(
                            RoundedRectangle(cornerRadius: Theme.Radius.lg)
                                .stroke(style: StrokeStyle(lineWidth: 1.5, dash: [6]))
                                .foregroundStyle(Theme.Color.border)
                        )
                    }
                }
            }

            if let error = errorText ?? error {
                Text(error).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
            }

            Text("Фото проверяются при жалобах. Чужие фотографии запрещены правилами.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)

            if photoIDs.count > 1 {
                Text("Нажмите на фото, чтобы сделать его главным или удалить.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .onChange(of: pickerItems) { _, items in
            Task { await load(items) }
        }
    }

    private func photoCell(id: String, index: Int) -> some View {
        ZStack(alignment: .topLeading) {
            ProfilePhoto(photoID: id)
                .frame(height: 160)
                .frame(maxWidth: .infinity)
                .clipped()
                .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.lg))

            if index == 0 {
                Text("Главное")
                    .font(Theme.Font.caption2)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(Theme.Color.accent))
                    .foregroundStyle(.white)
                    .padding(6)
            }
        }
        .contextMenu {
            if index != 0 {
                Button("Сделать главным") {
                    let id = photoIDs.remove(at: index)
                    photoIDs.insert(id, at: 0)
                }
            }
            Button("Удалить", role: .destructive) {
                PhotoStore.shared.delete(id)
                photoIDs.removeAll { $0 == id }
            }
        }
        .onTapGesture {
            // Быстрый способ: тап по неглавному фото делает его главным.
            guard index != 0 else { return }
            let id = photoIDs.remove(at: index)
            photoIDs.insert(id, at: 0)
        }
    }

    private func load(_ items: [PhotosPickerItem]) async {
        error = nil
        for item in items {
            guard photoIDs.count < maxPhotos else { break }
            guard let data = try? await item.loadTransferable(type: Data.self),
                  let image = UIImage(data: data) else {
                error = "Не удалось прочитать фото"
                continue
            }
            if let id = PhotoStore.shared.save(image) {
                photoIDs.append(id)
            } else {
                error = "Не удалось сохранить фото"
            }
        }
        pickerItems = []
    }
}

// MARK: - Город

struct CityPicker: View {
    @Binding var city: String
    @State private var isSearching = false
    @State private var query = ""

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Button {
                isSearching = true
            } label: {
                HStack {
                    Image(systemName: "mappin.and.ellipse")
                        .foregroundStyle(Theme.Color.accentSoft)
                    Text(city.isEmpty ? "Выберите город" : city)
                        .foregroundStyle(city.isEmpty ? Theme.Color.textSecondary : Theme.Color.textPrimary)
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
        .sheet(isPresented: $isSearching) { CitySearchSheet(city: $city) }
    }
}

struct CitySearchSheet: View {
    @Binding var city: String
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var results: [String] {
        guard !query.isEmpty else { return Cities.all }
        return Cities.all.filter { $0.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        NavigationStack {
            List {
                if !query.isEmpty && query.count >= 2 {
                    Button {
                        city = query
                        dismiss()
                    } label: {
                        Label("Указать «\(query)»", systemImage: "plus.circle")
                    }
                }
                ForEach(results, id: \.self) { item in
                    Button {
                        city = item
                        dismiss()
                    } label: {
                        HStack {
                            Text(item).foregroundStyle(Theme.Color.textPrimary)
                            Spacer()
                            if item == city {
                                Image(systemName: "checkmark").foregroundStyle(Theme.Color.accent)
                            }
                        }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Theme.Color.background)
            .searchable(text: $query, prompt: "Найти город")
            .navigationTitle("Город")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Закрыть") { dismiss() }
                }
            }
        }
    }
}

// MARK: - О себе

struct BioEditor: View {
    @Binding var text: String
    var limit = 300

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            TextField("Например: люблю горы, кофе и спонтанные поездки", text: $text, axis: .vertical)
                .lineLimit(4...8)
                .font(Theme.Font.body)
                .padding(Theme.Spacing.md)
                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                .onChange(of: text) { _, value in
                    if value.count > limit { text = String(value.prefix(limit)) }
                }
            Text("\(text.count)/\(limit)")
                .font(Theme.Font.caption2)
                .foregroundStyle(Theme.Color.textSecondary)
        }
    }
}

// MARK: - Поток чипов

/// Простая раскладка «потоком» для чипов и тегов.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var rows: [[CGSize]] = [[]]
        var currentWidth: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if currentWidth + size.width > maxWidth, currentWidth > 0 {
                rows.append([])
                currentWidth = 0
            }
            rows[rows.count - 1].append(size)
            currentWidth += size.width + spacing
        }
        let height = rows.enumerated().reduce(0) { partial, row in
            partial + (row.element.map(\.height).max() ?? 0) + (row.offset == 0 ? 0 : spacing)
        }
        return CGSize(width: maxWidth == .infinity ? currentWidth : maxWidth, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x + size.width > bounds.maxX, x > bounds.minX {
                x = bounds.minX
                y += rowHeight + spacing
                rowHeight = 0
            }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}
