import SwiftUI
import PhotosUI

/// Редактирование анкеты: фото, имя, город, о себе, работа, рост, интересы, цель.
/// Сохранение — одна кнопка сверху, изменения применяются сразу.
struct ProfileEditView: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss

    @State private var draft: UserProfile
    @State private var showCity = false
    @State private var heightText: String

    init(profile: UserProfile) {
        _draft = State(initialValue: profile)
        _heightText = State(initialValue: profile.height.map(String.init) ?? "")
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                    // Фото
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        SectionTitle(text: "Фотографии")
                        PhotoEditor(photoIDs: $draft.photoIDs)
                    }

                    // Имя
                    LabeledField(title: "Имя", placeholder: "Анна", text: $draft.displayName, contentType: .givenName)

                    // Город
                    VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                        SectionTitle(text: "Город")
                        CityPicker(city: $draft.city)
                    }

                    // О себе
                    VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                        SectionTitle(text: "О себе")
                        BioEditor(text: $draft.bio)
                    }

                    // Работа и образование
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        SectionTitle(text: "Работа")
                        TextField("Кем работаете", text: $draft.job)
                            .font(Theme.Font.body)
                            .padding(Theme.Spacing.md)
                            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                        SectionTitle(text: "Образование")
                        TextField("Учебное заведение", text: $draft.education)
                            .font(Theme.Font.body)
                            .padding(Theme.Spacing.md)
                            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                    }

                    // Рост — вводится с клавиатуры (и стрелками тоже можно).
                    VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                        SectionTitle(text: "Рост")
                        HStack(spacing: Theme.Spacing.sm) {
                            TextField("175", text: $heightText)
                                .keyboardType(.numberPad)
                                .font(Theme.Font.body)
                                .padding(.horizontal, Theme.Spacing.md)
                                .frame(height: 46)
                                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
                                .onChange(of: heightText) { _, value in
                                    let digits = String(value.filter(\.isNumber).prefix(3))
                                    if digits != value { heightText = digits }
                                    draft.height = Int(digits).map { min(max($0, 120), 220) }
                                }
                            Text("см").foregroundStyle(Theme.Color.textSecondary)
                            Spacer()
                            Stepper("", value: Binding(
                                get: { draft.height ?? 170 },
                                set: { value in
                                    draft.height = value
                                    heightText = String(value)
                                }
                            ), in: 120...220)
                            .labelsHidden()
                        }
                    }

                    // Цель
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

                    // Интересы
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        SectionTitle(text: "Интересы (до 8)")
                        FlowLayout(spacing: Theme.Spacing.xs) {
                            ForEach(Interest.allCases) { interest in
                                ChipView(title: interest.title, isSelected: draft.interests.contains(interest)) {
                                    toggle(interest, in: &draft.interests, limit: 8)
                                }
                            }
                        }
                    }

                    // Кого ищу
                    VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                        SectionTitle(text: "Кого показывать в ленте")
                        FlowLayout(spacing: Theme.Spacing.xs) {
                            ForEach(GenderPreference.allCases) { preference in
                                ChipView(title: preference.title, isSelected: draft.seek == preference) {
                                    draft.seek = preference
                                }
                            }
                        }
                    }
                }
                .padding(Theme.Spacing.md)
                .padding(.bottom, Theme.Spacing.xl)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Редактирование")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Отмена") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Сохранить") {
                        session.updateProfile { profile in
                            var updated = draft
                            // Ключевые поля нельзя стереть случайно.
                            if updated.displayName.trimmingCharacters(in: .whitespaces).isEmpty {
                                updated.displayName = profile.displayName
                            }
                            profile = updated
                        }
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.accent)
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    private func toggle<T: Equatable>(_ value: T, in array: inout [T], limit: Int = 99) {
        if let index = array.firstIndex(of: value) {
            array.remove(at: index)
        } else if array.count < limit {
            array.append(value)
        }
    }
}
