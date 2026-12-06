import SwiftUI
import PhotosUI

/// Мой профиль: предпросмотр анкеты, как её видят другие, полнота профиля
/// и редактирование всех разделов.
struct ProfileView: View {
    @Environment(Session.self) private var session
    @State private var editing = false
    @State private var photoIndex = 0
    @State private var showOnboarding = false

    var body: some View {
        NavigationStack {
            Group {
                if let profile = session.profile {
                    content(profile)
                } else {
                    EmptyStateView(
                        symbol: "person.crop.circle.badge.plus",
                        title: "Анкета не заполнена",
                        message: "Заполните профиль — и вас начнут показывать в ленте.",
                        actionTitle: "Заполнить анкету",
                        action: { showOnboarding = true }
                    )
                }
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Профиль")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if session.profile != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Изменить") { editing = true }
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.accent)
                    }
                }
            }
            .sheet(isPresented: $editing) {
                if let profile = session.profile {
                    ProfileEditView(profile: profile)
                }
            }
            .sheet(isPresented: $showOnboarding) {
                OnboardingFlowView(profile: session.profile ?? .empty(phone: SecureStore.get(SecureStore.verifiedPhone) ?? ""))
            }
        }
    }

    private func content(_ profile: UserProfile) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                completeness(profile)

                // Фото + основное
                VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                    photoCarousel(profile)
                    HStack(alignment: .firstTextBaseline, spacing: Theme.Spacing.xs) {
                        Text("\(profile.displayName), \(profile.age)")
                            .font(Theme.Font.title)
                            .foregroundStyle(Theme.Color.textPrimary)
                        Spacer()
                        Button {
                            editing = true
                        } label: {
                            Image(systemName: "pencil.circle.fill")
                                .font(.system(size: 26))
                                .foregroundStyle(Theme.Color.accent)
                        }
                    }
                    HStack(spacing: 6) {
                        Image(systemName: "mappin.and.ellipse")
                        Text(profile.city.isEmpty ? "Город не указан" : profile.city)
                        if !profile.job.isEmpty {
                            Text("·")
                            Text(profile.job).lineLimit(1)
                        }
                    }
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)

                    if !profile.bio.isEmpty {
                        Text(profile.bio)
                            .font(Theme.Font.body)
                            .foregroundStyle(Theme.Color.textPrimary)
                    }
                }

                if !profile.interests.isEmpty {
                    section("Интересы") {
                        FlowLayout(spacing: 6) {
                            ForEach(profile.interests) { interest in
                                Text(interest.title)
                                    .font(Theme.Font.captionBold)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 7)
                                    .background(Capsule().fill(Theme.Color.surfaceElevated))
                            }
                        }
                    }
                }

                if !profile.goals.isEmpty {
                    section("Цель знакомств") {
                        Text(profile.goals.map(\.title).joined(separator: ", "))
                            .font(Theme.Font.body)
                    }
                }

                if !profile.education.isEmpty || profile.height != nil {
                    section("Обо мне") {
                        VStack(alignment: .leading, spacing: 6) {
                            if !profile.education.isEmpty {
                                detail("Образование", profile.education)
                            }
                            if let height = profile.height {
                                detail("Рост", "\(height) см")
                            }
                        }
                    }
                }

                if AdminSettings.isOwner(profile.phone) {
                    NavigationLink {
                        OwnerPageView()
                    } label: {
                        HStack(spacing: Theme.Spacing.sm) {
                            Image(systemName: "crown.fill").foregroundStyle(Theme.Color.accent)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Ваша публичная страница").font(Theme.Font.bodyStrong)
                                Text("Посты, подписчики, ссылка на анкету").font(Theme.Font.caption2)
                                    .foregroundStyle(Theme.Color.textSecondary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Theme.Color.textSecondary)
                        }
                        .foregroundStyle(Theme.Color.textPrimary)
                    }
                    .cardStyle()
                }

                visibleToggle(profile)
            }
            .padding(Theme.Spacing.md)
            .padding(.bottom, Theme.Spacing.xl)
        }
    }

    private func completeness(_ profile: UserProfile) -> some View {
        let score = completionScore(profile)
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Анкета заполнена на \(score)%")
                    .font(Theme.Font.captionBold)
                    .foregroundStyle(Theme.Color.textPrimary)
                Spacer()
                if score < 100 {
                    Button("Дозаполнить") { editing = true }
                        .font(Theme.Font.captionBold)
                        .foregroundStyle(Theme.Color.accent)
                }
            }
            ProgressView(value: Double(score), total: 100)
                .tint(Theme.Color.accent)
            if score < 100 {
                Text("Полные анкеты получают в разы больше симпатий.")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .cardStyle()
    }

    private func completionScore(_ profile: UserProfile) -> Int {
        var score = 0
        let checks: [Bool] = [
            !profile.displayName.isEmpty,
            !profile.city.isEmpty,
            profile.photoIDs.count >= 1,
            profile.photoIDs.count >= 3,
            !profile.bio.isEmpty,
            !profile.interests.isEmpty,
            !profile.goals.isEmpty,
            !profile.job.isEmpty
        ]
        for check in checks where check { score += 12 }
        return min(score, 99)
    }

    private func photoCarousel(_ profile: UserProfile) -> some View {
        Group {
            if profile.photoIDs.isEmpty {
                VStack(spacing: Theme.Spacing.xs) {
                    Image(systemName: "camera.fill")
                        .font(.system(size: 34))
                        .foregroundStyle(Theme.Color.textSecondary)
                    Text("Добавьте фото").font(Theme.Font.bodyStrong)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 380)
                .background(RoundedRectangle(cornerRadius: Theme.Radius.xl).fill(Theme.Color.surface))
                .onTapGesture { editing = true }
            } else {
                TabView(selection: $photoIndex) {
                    ForEach(Array(profile.photoIDs.enumerated()), id: \.offset) { index, id in
                        ProfilePhoto(photoID: id)
                            .frame(height: 420)
                            .clipped()
                            .tag(index)
                    }
                }
                .tabViewStyle(.page)
                .frame(height: 420)
                .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.xl))
            }
        }
    }

    private func visibleToggle(_ profile: UserProfile) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(profile.isHidden ? "Анкета скрыта" : "Анкета видна другим")
                    .font(Theme.Font.bodyStrong)
                Text(profile.isHidden
                     ? "Вас не показывают в ленте, но переписки остаются."
                     : "Вас показывают людям в выбранном городе.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            Spacer()
            Toggle("", isOn: Binding(
                get: { !profile.isHidden },
                set: { value in session.updateProfile { $0.isHidden = !value } }
            ))
            .labelsHidden()
            .tint(Theme.Color.accent)
        }
        .cardStyle()
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            SectionTitle(text: title)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func detail(_ title: String, _ value: String) -> some View {
        HStack(alignment: .top) {
            Text(title).foregroundStyle(Theme.Color.textSecondary)
            Spacer()
            Text(value).foregroundStyle(Theme.Color.textPrimary).multilineTextAlignment(.trailing)
        }
        .font(Theme.Font.body)
    }
}
