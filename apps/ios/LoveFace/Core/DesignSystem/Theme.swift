import SwiftUI
import UIKit

/// Дизайн-система: тёмный премиальный минимализм, сетка 4pt, палитра ТЗ.
/// Все отступы кратны 4. Контент — без декоративного шума, высокий контраст текста.
enum Theme {
    // Палитра (тёмная основа, тёплый акцент)
    enum Color {
        static let background = SwiftUI.Color(hex: 0x0E0F13)
        static let surface = SwiftUI.Color(hex: 0x171922)
        static let surfaceElevated = SwiftUI.Color(hex: 0x1F2230)
        static let border = SwiftUI.Color(hex: 0x2A2E3D)
        static let textPrimary = SwiftUI.Color(hex: 0xF2F3F7)
        static let textSecondary = SwiftUI.Color(hex: 0x9BA1B0)
        static let accent = SwiftUI.Color(hex: 0xFF5C7A)      // тёплый акцент (лайк)
        static let accentSoft = SwiftUI.Color(hex: 0xFF8FA3)
        static let success = SwiftUI.Color(hex: 0x3DDC84)
        static let warning = SwiftUI.Color(hex: 0xFFC857)
        static let danger = SwiftUI.Color(hex: 0xFF5A5A)
    }

    // Сетка 4pt
    enum Spacing {
        static let xxs: CGFloat = 4
        static let xs: CGFloat = 8
        static let sm: CGFloat = 12
        static let md: CGFloat = 16
        static let lg: CGFloat = 24
        static let xl: CGFloat = 32
        static let xxl: CGFloat = 48
    }

    enum Radius {
        static let sm: CGFloat = 8
        static let md: CGFloat = 12
        static let lg: CGFloat = 20
        static let pill: CGFloat = 999
    }

    enum Font {
        static let largeTitle = SwiftUI.Font.system(size: 32, weight: .bold, design: .rounded)
        static let title = SwiftUI.Font.system(size: 24, weight: .semibold, design: .rounded)
        static let title2 = SwiftUI.Font.system(size: 20, weight: .semibold, design: .rounded)
        static let headline = SwiftUI.Font.system(size: 18, weight: .semibold)
        static let body = SwiftUI.Font.system(size: 15, weight: .regular)
        static let caption = SwiftUI.Font.system(size: 13, weight: .regular)
        static let captionBold = SwiftUI.Font.system(size: 13, weight: .semibold)
    }
}

extension Color where Self == SwiftUI.Color {
    init(hex: UInt32) {
        let r = Double((hex >> 16) & 0xFF) / 255
        let g = Double((hex >> 8) & 0xFF) / 255
        let b = Double(hex & 0xFF) / 255
        self = SwiftUI.Color(red: r, green: g, blue: b)
    }
}

// MARK: - Общие компоненты

/// Основная кнопка с гарантированной доступностью (min 44pt).
struct PrimaryButtonStyle: ButtonStyle {
    var color: SwiftUI.Color = Theme.Color.accent
    var isLoading: Bool = false

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: Theme.Spacing.xs) {
            if isLoading { ProgressView().tint(.white) }
            configuration.label
        }
        .font(Theme.Font.headline)
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, minHeight: 52)
        .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(color.opacity(configuration.isPressed ? 0.8 : 1)))
        .contentShape(Rectangle())
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.Font.headline)
            .foregroundStyle(Theme.Color.textPrimary)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).stroke(Theme.Color.border, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// Поле ввода с подписью и поддержкой ошибок, доступное для VoiceOver.
struct LabeledField: View {
    let title: String
    let placeholder: String
    @Binding var text: String
    var secure: Bool = false
    var keyboard: UIKeyboardType = .default
    var errorText: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Text(title)
                .font(Theme.Font.captionBold)
                .foregroundStyle(Theme.Color.textSecondary)
            Group {
                if secure {
                    SecureField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text)
                }
            }
            .keyboardType(keyboard)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .padding(.horizontal, Theme.Spacing.md)
            .frame(minHeight: 52)
            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.md).stroke(errorText == nil ? Theme.Color.border : Theme.Color.danger, lineWidth: 1))
            .accessibilityLabel(title)
            if let errorText {
                Text(errorText).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
            }
        }
    }
}

/// Заглушка «нет соединения» / «пусто» — единый вид для offline-состояний.
struct EmptyStateView: View {
    let icon: String
    let title: String
    let message: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(spacing: Theme.Spacing.md) {
            Image(systemName: icon)
                .font(.system(size: 44, weight: .light))
                .foregroundStyle(Theme.Color.textSecondary)
            Text(title).font(Theme.Font.headline).foregroundStyle(Theme.Color.textPrimary)
            Text(message)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textSecondary)
                .multilineTextAlignment(.center)
            if let actionTitle, let action {
                Button(actionTitle, action: action).buttonStyle(SecondaryButtonStyle()).frame(maxWidth: 260)
            }
        }
        .padding(Theme.Spacing.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Аватар-кружок с инициалом — используется там, где фото недоступно.
struct AvatarView: View {
    let photoId: String?
    let name: String
    var size: CGFloat = 48

    var body: some View {
        ZStack {
            Circle().fill(Theme.Color.surfaceElevated)
            if let photoId, let url = MediaURL.photo(photoId) {
                AsyncImage(url: url) { phase in
                    if case .success(let image) = phase {
                        image.resizable().scaledToFill()
                    } else {
                        Text(initial).font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(Theme.Color.textSecondary)
                    }
                }
            } else {
                Text(initial).font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityLabel("Фото \(name)")
    }

    private var initial: String { String(name.prefix(1)).uppercased() }
}

/// Безопасные URL для медиа. Фото требуют авторизации на backend,
/// поэтому для демонстрации используется тот же API-хост (см. MediaLoader для токена).
enum MediaURL {
    static func photo(_ id: String) -> URL? {
        URL(string: APIClient.defaultBaseURL.absoluteString + "/api/v1/media/photo/\(id)")
    }
}

/// Аватар, который грузит фото с токеном (медиа на backend закрыты авторизацией).
/// Раньше здесь был AsyncImage без заголовка — на устройстве аватарки не появлялись.
struct AuthorizedAvatar: View {
    let photoId: String?
    let name: String
    var size: CGFloat = 48
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Circle().fill(Theme.Color.surfaceElevated)
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Text(initial)
                    .font(.system(size: size * 0.4, weight: .semibold))
                    .foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .task(id: photoId) { await load() }
        .accessibilityLabel("Фото \(name)")
    }

    private func load() async {
        guard let photoId, let url = MediaURL.photo(photoId) else { image = nil; return }
        if let cached = ImageCache.shared.get(url) { image = cached; return }
        guard let token = TokenStore.shared.accessToken else { return }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.cachePolicy = .returnCacheDataElseLoad
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, http.statusCode < 400,
           let ui = UIImage(data: data) {
            ImageCache.shared.put(url, ui)
            image = ui
        }
    }

    private var initial: String { String(name.prefix(1)).uppercased() }
}

/// Небольшой кэш картинок, чтобы аватары не перезагружались на каждый экран.
final class ImageCache {
    static let shared = ImageCache()
    private let cache = NSCache<NSURL, UIImage>()
    func get(_ url: URL) -> UIImage? { cache.object(forKey: url as NSURL) }
    func put(_ url: URL, _ image: UIImage) { cache.setObject(image, forKey: url as NSURL) }
}
