import SwiftUI
import UIKit

/// Дизайн-система: тёмная тема, крупные фото, градиентный акцент.
/// Отступы кратны 4, минимальная зона нажатия 44 pt.
enum Theme {
    enum Color {
        static let background = SwiftUI.Color(hex: 0x0B0C10)
        static let surface = SwiftUI.Color(hex: 0x15171F)
        static let surfaceElevated = SwiftUI.Color(hex: 0x1E212C)
        static let border = SwiftUI.Color(hex: 0x2B2F3C)
        static let textPrimary = SwiftUI.Color(hex: 0xF5F6FA)
        static let textSecondary = SwiftUI.Color(hex: 0x9CA1B2)
        static let accent = SwiftUI.Color(hex: 0xFF3B6B)
        static let accentSoft = SwiftUI.Color(hex: 0xFF6B93)
        static let like = SwiftUI.Color(hex: 0x2BD97C)
        static let skip = SwiftUI.Color(hex: 0x8B90A0)
        static let star = SwiftUI.Color(hex: 0x4BA3FF)
        static let warning = SwiftUI.Color(hex: 0xFFB020)
        static let danger = SwiftUI.Color(hex: 0xFF4D4F)
        static let success = SwiftUI.Color(hex: 0x36D399)

        static var accentGradient: LinearGradient {
            LinearGradient(colors: [accent, accentSoft], startPoint: .topLeading, endPoint: .bottomTrailing)
        }
        static var photoScrim: LinearGradient {
            LinearGradient(colors: [.clear, .black.opacity(0.15), .black.opacity(0.85)],
                           startPoint: .center, endPoint: .bottom)
        }
    }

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
        static let lg: CGFloat = 18
        static let xl: CGFloat = 24
        static let pill: CGFloat = 999
    }

    enum Font {
        static let largeTitle = SwiftUI.Font.system(size: 32, weight: .bold, design: .rounded)
        static let title = SwiftUI.Font.system(size: 24, weight: .bold, design: .rounded)
        static let title2 = SwiftUI.Font.system(size: 20, weight: .semibold, design: .rounded)
        static let headline = SwiftUI.Font.system(size: 17, weight: .semibold)
        static let body = SwiftUI.Font.system(size: 15, weight: .regular)
        static let bodyStrong = SwiftUI.Font.system(size: 15, weight: .semibold)
        static let caption = SwiftUI.Font.system(size: 13, weight: .regular)
        static let captionBold = SwiftUI.Font.system(size: 13, weight: .semibold)
        static let caption2 = SwiftUI.Font.system(size: 11, weight: .medium)
    }
}

extension SwiftUI.Color {
    init(hex: UInt32) {
        let r = Double((hex >> 16) & 0xFF) / 255
        let g = Double((hex >> 8) & 0xFF) / 255
        let b = Double(hex & 0xFF) / 255
        self = SwiftUI.Color(red: r, green: g, blue: b)
    }
}

// MARK: - Кнопки

/// Главная кнопка: градиент, высота 52.
struct PrimaryButtonStyle: ButtonStyle {
    var isLoading = false
    var enabled = true

    func makeBody(configuration: Configuration) -> some View {
        ZStack {
            if enabled {
                Theme.Color.accentGradient
            } else {
                Theme.Color.surfaceElevated
            }
            if isLoading {
                ProgressView().tint(.white)
            } else {
                configuration.label
                    .font(Theme.Font.bodyStrong)
                    .foregroundStyle(enabled ? .white : Theme.Color.textSecondary)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 52)
        .clipShape(Capsule())
        .opacity(configuration.isPressed ? 0.85 : 1)
        .scaleEffect(configuration.isPressed ? 0.99 : 1)
        .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// Компактная главная кнопка: те же цвета, но 42 pt и не на всю ширину —
/// чтобы на экране регистрации не было «гигантских» кнопок.
struct CompactPrimaryButtonStyle: ButtonStyle {
    var isLoading = false
    var enabled = true

    func makeBody(configuration: Configuration) -> some View {
        ZStack {
            if enabled { Theme.Color.accentGradient } else { Theme.Color.surfaceElevated }
            if isLoading {
                ProgressView().tint(.white).scaleEffect(0.8)
            } else {
                configuration.label
                    .font(Theme.Font.bodyStrong)
                    .foregroundStyle(enabled ? .white : Theme.Color.textSecondary)
            }
        }
        .padding(.horizontal, Theme.Spacing.lg)
        .frame(minHeight: 42)
        .clipShape(Capsule())
        .opacity(configuration.isPressed ? 0.85 : 1)
    }
}

/// Вторичная кнопка: обводка.
struct SecondaryButtonStyle: ButtonStyle {
    var compact = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.Font.bodyStrong)
            .foregroundStyle(Theme.Color.textPrimary)
            .padding(.horizontal, compact ? Theme.Spacing.sm : Theme.Spacing.md)
            .frame(maxWidth: compact ? nil : .infinity, minHeight: compact ? 36 : 48)
            .background(Capsule().fill(Theme.Color.surfaceElevated))
            .overlay(Capsule().stroke(Theme.Color.border, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

// MARK: - Поля ввода

struct LabeledField: View {
    let title: String
    let placeholder: String
    @Binding var text: String
    var secure = false
    var keyboard: UIKeyboardType = .default
    var contentType: UITextContentType?
    var errorText: String?
    var caption: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            if !title.isEmpty {
                Text(title)
                    .font(Theme.Font.captionBold)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            Group {
                if secure {
                    SecureField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text)
                }
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .keyboardType(keyboard)
            .textContentType(contentType)
            .font(Theme.Font.body)
            .foregroundStyle(Theme.Color.textPrimary)
            .padding(.horizontal, Theme.Spacing.md)
            .frame(minHeight: 52)
            .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
            .overlay(
                RoundedRectangle(cornerRadius: Theme.Radius.md)
                    .stroke(errorText == nil ? Theme.Color.border : Theme.Color.danger, lineWidth: 1)
            )
            if let errorText {
                Text(errorText).font(Theme.Font.caption).foregroundStyle(Theme.Color.danger)
            }
            if let caption {
                Text(caption).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
            }
        }
    }
}

// MARK: - Чипы и теги

struct ChipView: View {
    let title: String
    var isSelected = false
    var action: (() -> Void)?

    var body: some View {
        Button {
            action?()
        } label: {
            Text(title)
                .font(Theme.Font.captionBold)
                .foregroundStyle(isSelected ? .white : Theme.Color.textPrimary)
                .padding(.horizontal, Theme.Spacing.md)
                .frame(minHeight: 36)
                .background(
                    Capsule().fill(isSelected ? Theme.Color.accent : Theme.Color.surfaceElevated)
                )
                .overlay(Capsule().stroke(isSelected ? .clear : Theme.Color.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Фотографии

/// Фото из локального хранилища или из системного каталога (bundle:).
struct ProfilePhoto: View {
    let photoID: String?
    var contentMode: ContentMode = .fill

    var body: some View {
        if let photoID, let image = Self.image(photoID) {
            Image(uiImage: image)
                .resizable()
                .aspectRatio(contentMode: contentMode)
        } else {
            ZStack {
                Theme.Color.surfaceElevated
                Image(systemName: "person.fill")
                    .font(.system(size: 40))
                    .foregroundStyle(Theme.Color.textSecondary.opacity(0.5))
            }
        }
    }

    static func image(_ id: String) -> UIImage? {
        if id.hasPrefix("bundle:") {
            return UIImage(named: String(id.dropFirst("bundle:".count)))
        }
        return PhotoStore.shared.image(id)
    }
}

struct AvatarView: View {
    let photoID: String?
    let name: String
    var size: CGFloat = 48

    var body: some View {
        ZStack {
            Circle().fill(Theme.Color.surfaceElevated)
            if photoID != nil {
                ProfilePhoto(photoID: photoID)
            } else {
                Text(String(name.prefix(1)).uppercased())
                    .font(.system(size: size * 0.4, weight: .semibold))
                    .foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityLabel("Фото \(name)")
    }
}

// MARK: - Прочее

struct SectionTitle: View {
    let text: String
    var body: some View {
        Text(text)
            .font(Theme.Font.captionBold)
            .foregroundStyle(Theme.Color.textSecondary)
            .textCase(.uppercase)
            .kerning(0.6)
    }
}

struct EmptyStateView: View {
    let symbol: String
    let title: String
    let message: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(spacing: Theme.Spacing.sm) {
            Image(systemName: symbol)
                .font(.system(size: 44, weight: .light))
                .foregroundStyle(Theme.Color.accentSoft)
            Text(title).font(Theme.Font.title2).foregroundStyle(Theme.Color.textPrimary)
            Text(message)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textSecondary)
                .multilineTextAlignment(.center)
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(SecondaryButtonStyle())
                    .frame(maxWidth: 240)
                    .padding(.top, Theme.Spacing.xs)
            }
        }
        .padding(Theme.Spacing.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

extension View {
    /// Тап по пустому месту скрывает клавиатуру.
    /// Раньше она «тупо висела» — это раздражало при переписке.
    func dismissKeyboardOnTap() -> some View {
        simultaneousGesture(
            TapGesture().onEnded {
                UIApplication.shared.sendAction(
                    #selector(UIResponder.resignFirstResponder),
                    to: nil, from: nil, for: nil
                )
            }
        )
    }

    /// Скрытие клавиатуры тапом — для отдельных полей ввода:
    /// `TextField(...).hideKeyboardOnTap()`.
    func hideKeyboardOnTap() -> some View {
        self.onTapGesture {
            UIApplication.shared.sendAction(
                #selector(UIResponder.resignFirstResponder),
                to: nil, from: nil, for: nil
            )
        }
    }

    func cardStyle() -> some View {
        self
            .padding(Theme.Spacing.md)
            .background(RoundedRectangle(cornerRadius: Theme.Radius.lg).fill(Theme.Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.lg).stroke(Theme.Color.border, lineWidth: 1))
    }
}

/// Всплывающее уведомление сверху — вместо полноэкранных модалок.
struct ToastBanner: View {
    let text: String

    var body: some View {
        HStack(spacing: Theme.Spacing.xs) {
            Image(systemName: "sparkles").foregroundStyle(Theme.Color.accentSoft)
            Text(text)
                .font(Theme.Font.captionBold)
                .foregroundStyle(Theme.Color.textPrimary)
        }
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.vertical, 10)
        .background(Capsule().fill(Theme.Color.surfaceElevated))
        .overlay(Capsule().stroke(Theme.Color.border, lineWidth: 1))
        .shadow(color: .black.opacity(0.35), radius: 12, y: 6)
        .transition(.move(edge: .top).combined(with: .opacity))
    }
}

/// Фейерверк для экрана совпадения: частицы разлетаются и гаснут.
struct FireworksView: View {
    var isActive: Bool
    @State private var burst = false

    private let colors: [Color] = [Theme.Color.accent, Theme.Color.accentSoft,
                                   Theme.Color.star, Theme.Color.like, .white]

    var body: some View {
        Canvas { context, size in
            guard burst else { return }
            let center = CGPoint(x: size.width / 2, y: size.height * 0.42)
            let radius = min(size.width, size.height) * 0.42
            for index in 0..<28 {
                let angle = Double(index) / 28 * .pi * 2
                let distance = radius * (0.55 + Double(index % 5) * 0.09)
                let point = CGPoint(
                    x: center.x + CGFloat(cos(angle)) * distance,
                    y: center.y + CGFloat(sin(angle)) * distance
                )
                let dot = Path(ellipseIn: CGRect(x: point.x - 2.5, y: point.y - 2.5, width: 5, height: 5))
                context.fill(dot, with: .color(colors[index % colors.count]))
            }
        }
        .allowsHitTesting(false)
        .opacity(burst ? 1 : 0)
        .animation(.easeOut(duration: 0.9), value: burst)
        .onChange(of: isActive) { _, active in
            guard active else { return }
            burst = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { burst = true }
        }
    }
}
