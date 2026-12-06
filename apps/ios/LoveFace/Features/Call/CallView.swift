import SwiftUI

/// Экран звонка (LiveKit SDK подключается через SPM — см. Package.swift/README).
/// Пока SDK не подключён, экран честно показывает состояние «провайдер не настроен»
/// или предлагает подключить LiveKit, вместо имитации видео/аудио.
struct CallView: View {
    let call: StartCallResult
    @Environment(\.dismiss) private var dismiss
    @State private var elapsed: TimeInterval = 0
    @State private var timer: Timer?

    var body: some View {
        VStack(spacing: Theme.Spacing.lg) {
            Spacer()
            AvatarView(photoId: nil, name: "Звонок", size: 120)
            Text(call.status).font(Theme.Font.title).foregroundStyle(Theme.Color.textPrimary)
            Text(timeText).font(Theme.Font.headline).foregroundStyle(Theme.Color.textSecondary).monospacedDigit()
            if call.token == nil {
                Text("Звонок создан, но LiveKit-сервер не настроен.\nСекрет LiveKit никогда не покидает сервер; клиенту нужен только токен — настройте LIVEKIT_* на backend.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.warning)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, Theme.Spacing.lg)
            } else {
                Text("Токен получен. Подключите LiveKit Swift SDK для медиа-сессии.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
            Spacer()
            Button(role: .destructive) { dismiss() } label: {
                Label("Завершить", systemImage: "phone.down.fill")
            }
            .buttonStyle(PrimaryButtonStyle(color: Theme.Color.danger))
            .padding(.horizontal, Theme.Spacing.lg)
            .padding(.bottom, Theme.Spacing.xl)
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .onAppear {
            timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
                Task { @MainActor in elapsed += 1 }
            }
        }
        .onDisappear { timer?.invalidate() }
        .interactiveDismissDisabled()
    }

    private var timeText: String {
        let m = Int(elapsed) / 60
        let s = Int(elapsed) % 60
        return String(format: "%02d:%02d", m, s)
    }
}
