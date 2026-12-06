import SwiftUI
import PhotosUI

/// Мой профиль: фото, данные, % заполнения, редактирование, публикация, предпросмотр.
struct ProfileView: View {
    @EnvironmentObject var session: SessionStore
    @StateObject private var model = ProfileViewModel()
    @State private var pickerItems: [PhotosPickerItem] = []

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.lg) {
                    header
                    completenessCard
                    photosSection
                    detailsSection
                    publishSection
                }
                .padding(Theme.Spacing.lg)
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .navigationTitle("Профиль")
            .task {
                await model.load()
                await session.refreshProfile()
            }
            .onChange(of: pickerItems) { _, items in
                Task {
                    for item in items {
                        if let data = try? await item.loadTransferable(type: Data.self) {
                            await model.uploadPhoto(data)
                        }
                    }
                    pickerItems = []
                }
            }
        }
    }

    private var header: some View {
        HStack(spacing: Theme.Spacing.md) {
            AuthorizedAvatar(photoId: session.myProfile?.mainPhotoId, name: session.myProfile?.displayName ?? "?", size: 72)
            VStack(alignment: .leading, spacing: Theme.Spacing.xxs) {
                Text(session.myProfile?.displayName ?? "Анкета не заполнена")
                    .font(Theme.Font.title)
                    .foregroundStyle(Theme.Color.textPrimary)
                if let city = session.myProfile?.cityName {
                    Label(city, systemImage: "mappin").font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                }
                if session.myProfile?.isPaused == true {
                    Text("Анкета на паузе").font(Theme.Font.captionBold).foregroundStyle(Theme.Color.warning)
                }
            }
            Spacer()
        }
    }

    private var completenessCard: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            HStack {
                Text("Заполнение").font(Theme.Font.captionBold).foregroundStyle(Theme.Color.textSecondary)
                Spacer()
                Text("\(model.completeness)%").font(Theme.Font.captionBold).foregroundStyle(Theme.Color.accent)
            }
            ProgressView(value: Double(model.completeness), total: 100)
                .tint(Theme.Color.accent)
            if model.completeness < 100 {
                Text(model.nextTip).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .padding(Theme.Spacing.md)
        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
    }

    private var photosSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            HStack {
                Text("Фото").font(Theme.Font.headline).foregroundStyle(Theme.Color.textPrimary)
                Spacer()
                PhotosPicker(selection: $pickerItems, maxSelectionCount: 10 - model.photos.count, matching: .images) {
                    Label("Добавить", systemImage: "plus")
                        .font(Theme.Font.captionBold)
                        .foregroundStyle(Theme.Color.accent)
                }
                .disabled(model.photos.count >= 10)
            }
            Text("До 10 фото. Первое — главное; порядок перетаскиванием.")
                .font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Theme.Spacing.xs), count: 3), spacing: Theme.Spacing.xs) {
                ForEach(model.photos) { photo in
                    ZStack(alignment: .topTrailing) {
                        AuthorizedAvatar(photoId: photo.id, name: "фото", size: 96)
                            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.sm))
                            .onTapGesture { Task { await model.makeMain(photo) } }
                        if photo.moderationStatus == "PENDING" {
                            Text("на проверке")
                                .font(.system(size: 9, weight: .semibold))
                                .padding(3)
                                .background(Capsule().fill(Theme.Color.warning))
                                .foregroundStyle(.black)
                                .padding(4)
                        }
                        if session.myProfile?.mainPhotoId == photo.id {
                            Image(systemName: "star.fill").font(.system(size: 12)).foregroundStyle(Theme.Color.warning).padding(6)
                        }
                    }
                }
            }
            if model.isUploading { ProgressView().tint(Theme.Color.accent) }
        }
    }

    private var detailsSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            LabeledField(title: "Имя", placeholder: "Как к вам обращаться", text: $model.displayName)
            LabeledField(title: "Город", placeholder: "Москва", text: $model.cityName)
            LabeledField(title: "О себе", placeholder: "Коротко о себе", text: $model.bio)
            Picker("Цель знакомств", selection: $model.goal) {
                Text("Не выбрано").tag("")
                Text("Серьёзные отношения").tag("SERIOUS")
                Text("Дружба").tag("FRIENDSHIP")
                Text("Общение").tag("CHATTING")
            }
            .font(Theme.Font.body)
            Button("Сохранить") { Task { await model.save(); await session.refreshProfile() } }
                .buttonStyle(PrimaryButtonStyle(isLoading: model.isSaving))
        }
        .padding(Theme.Spacing.md)
        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
    }

    private var publishSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            Text("Публикация").font(Theme.Font.headline).foregroundStyle(Theme.Color.textPrimary)
            Text("Анкета видна другим только после принятия документов, заполнения имени, города и хотя бы одного фото.")
                .font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
            Button("Опубликовать анкету") { Task { await model.publish(); await session.refreshProfile() } }
                .buttonStyle(PrimaryButtonStyle(color: Theme.Color.success, isLoading: model.isPublishing))
            if let message = model.message {
                Text(message).font(Theme.Font.caption).foregroundStyle(Theme.Color.success)
            }
        }
        .padding(Theme.Spacing.md)
        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
    }
}

@MainActor
final class ProfileViewModel: ObservableObject {
    @Published var displayName = ""
    @Published var cityName = ""
    @Published var bio = ""
    @Published var goal = ""
    @Published private(set) var photos: [PhotoRef] = []
    @Published private(set) var completeness = 0
    @Published private(set) var isSaving = false
    @Published private(set) var isUploading = false
    @Published private(set) var isPublishing = false
    @Published var message: String?

    private struct MediaList: Decodable {
        let photos: [PhotoRef]
        let mainPhotoId: String?
        let limits: Limits?
        struct Limits: Decodable { let maxPhotos: Int?; let maxVideoSec: Int? }
    }

    var nextTip: String {
        if photos.isEmpty { return "Добавьте хотя бы одно фото — без него анкету нельзя опубликовать." }
        if cityName.isEmpty { return "Укажите город." }
        if bio.isEmpty { return "Добавьте описание — так больше откликов." }
        return "Заполните интересы и цели."
    }

    func load() async {
        do {
            let me: MyProfile = try await APIClient.shared.get("/profiles/me")
            displayName = me.profile.displayName
            cityName = me.profile.cityName ?? ""
            bio = me.profile.bio ?? ""
            completeness = me.profile.completeness ?? 0
            let media: MediaList = try await APIClient.shared.get("/profiles/me/media")
            photos = media.photos
        } catch { /* профиль может быть ещё не создан */ }
    }

    func save() async {
        isSaving = true
        // Первое сохранение требует явный gender (back-end не подставляет техн. дефолт).
        _ = try? await APIClient.shared.patch("/profiles/me", body: ProfileUpdateDTO(displayName: displayName, gender: nil, cityName: cityName, bio: bio)) as MyProfile
        await load()
        isSaving = false
    }

    func uploadPhoto(_ data: Data) async {
        isUploading = true
        defer { isUploading = false }
        guard let url = URL(string: APIClient.defaultBaseURL.absoluteString + "/api/v1/profiles/me/media/photos") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        let boundary = "----LF\(UUID().uuidString)"
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        if let token = TokenStore.shared.accessToken { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        var body = Data()
        body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"photo.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".data(using: .utf8)!)
        body.append(data)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
        req.httpBody = body
        if let (_, resp) = try? await URLSession.shared.data(for: req), let http = resp as? HTTPURLResponse, http.statusCode >= 400 {
            message = "Фото не загружено (проверьте формат и размер)."
        }
        await load()
    }

    func makeMain(_ photo: PhotoRef) async {
        struct MainDTO: Encodable { let photoId: String }
        struct Ok: Decodable { let ok: Bool? }
        _ = try? await APIClient.shared.patch("/profiles/me/media/main-photo", body: MainDTO(photoId: photo.id)) as Ok
        await load()
    }

    func publish() async {
        isPublishing = true
        message = nil
        defer { isPublishing = false }
        do {
            struct PublishResult: Decodable { let ok: Bool? }
            _ = try await APIClient.shared.post("/profiles/me/publish", body: PublishDTO()) as PublishResult
            message = "Анкета опубликована."
        } catch {
            message = (error as? LocalizedError)?.errorDescription
        }
    }
}
