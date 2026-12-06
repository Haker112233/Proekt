import SwiftUI
import AVFoundation
import PhotosUI

/// Переписка: сообщения, отметка о прочтении, меню (уведомления, жалоба, блокировка),
/// быстрые ответы в пустом чате — чтобы было просто начать разговор.
struct ChatDetailView: View {
    let chatID: String
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @State private var showReport = false
    @State private var showBlockConfirm = false
    @State private var showDetails = false
    @State private var showProfile = false
    @State private var scrollID: String?
    @State private var recorder = MediaRecorder()
    @State private var showAttach = false
    @State private var pickerPhoto = false
    @State private var pickerVideo = false
    @State private var pickedPhoto: PhotosPickerItem?
    @State private var pickedVideo: PhotosPickerItem?
    @State private var attachError: String?
    @State private var showCamera = false

    private var chat: Chat? { LocalStore.shared.chat(id: chatID) }

    var body: some View {
        VStack(spacing: 0) {
            if let chat {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: Theme.Spacing.xs) {
                            matchHeader(chat)
                            ForEach(chat.messages) { message in
                                MessageBubble(message: message, avatarID: chat.person.mainPhotoID)
                                    .id(message.id)
                            }
                            if chat.messages.isEmpty { starters(chat) }
                        }
                        .padding(Theme.Spacing.md)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .dismissKeyboardOnTap()
                    .onChange(of: chat.messages.count) { _, _ in
                        if let last = chat.messages.last {
                            withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
                        }
                    }
                    .onAppear {
                        if let last = chat.messages.last { scrollID = last.id }
                        LocalStore.shared.markRead(chatID: chatID)
                        session.refreshCounts()
                    }
                }
                if chat.isAwaitingReply {
                    awaitingReplyBar(chat)
                } else if recorder.isRecording {
                    recordingBar
                } else {
                    composer(chat)
                }
            } else {
                EmptyStateView(symbol: "bubble.left", title: "Чат не найден", message: "Возможно, переписка удалена.")
            }
        }
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Button {
                    showProfile = true
                } label: {
                    HStack(spacing: 6) {
                        AvatarView(photoID: chat?.person.mainPhotoID, name: chat?.person.displayName ?? "?", size: 28)
                        VStack(spacing: 0) {
                            Text(chat?.person.displayName ?? "")
                                .font(Theme.Font.captionBold)
                                .foregroundStyle(Theme.Color.textPrimary)
                            if chat?.person.isOnline == true {
                                Text("онлайн").font(.system(size: 10)).foregroundStyle(Theme.Color.success)
                            }
                        }
                        Image(systemName: "chevron.down")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .sheet(isPresented: $showProfile) {
            if let person = chat?.person {
                PersonDetailsSheet(person: person)
            }
        }
        .sheet(isPresented: $showReport) {
            if let person = chat?.person {
                ReportSheet(person: person, source: .chat)
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        LocalStore.shared.toggleMute(chatID: chatID)
                        session.refreshCounts()
                    } label: {
                        Label((chat?.isMuted ?? false) ? "Включить уведомления" : "Отключить уведомления",
                              systemImage: (chat?.isMuted ?? false) ? "bell" : "bell.slash")
                    }
                    Button {
                        LocalStore.shared.togglePin(chatID: chatID)
                        session.refreshCounts()
                    } label: {
                        Label((chat?.isPinned ?? false) ? "Открепить чат" : "Закрепить чат",
                              systemImage: (chat?.isPinned ?? false) ? "pin.slash" : "pin")
                    }
                    Button { showProfile = true } label: {
                        Label("Открыть профиль", systemImage: "person.crop.circle")
                    }
                    Button { showReport = true } label: {
                        Label("Пожаловаться", systemImage: "exclamationmark.bubble")
                    }
                    Button(role: .destructive) { showBlockConfirm = true } label: {
                        Label("Заблокировать", systemImage: "hand.raised")
                    }
                    Button(role: .destructive) {
                        LocalStore.shared.deleteChat(id: chatID)
                        session.refreshCounts()
                        dismiss()
                    } label: {
                        Label("Удалить чат", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .alert("Заблокировать \(chat?.person.displayName ?? "")?", isPresented: $showBlockConfirm) {
            Button("Заблокировать", role: .destructive) {
                if let person = chat?.person {
                    LocalStore.shared.block(person: person)
                    session.refreshCounts()
                    dismiss()
                }
            }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Человек исчезнет из ленты и симпатий, переписка закроется.")
        }
    }

    // MARK: Шапка и быстрые ответы

    private func matchHeader(_ chat: Chat) -> some View {
        VStack(spacing: Theme.Spacing.sm) {
            AvatarView(photoID: chat.person.mainPhotoID, name: chat.person.displayName, size: 84)
            Text("Вы совпали — самое время поздороваться.")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Spacing.lg)
    }

    private func starters(_ chat: Chat) -> some View {
        VStack(spacing: Theme.Spacing.xs) {
            ForEach(startersFor(chat), id: \.self) { text in
                Button {
                    send(text)
                } label: {
                    HStack {
                        Text(text).font(Theme.Font.body)
                        Spacer()
                        Image(systemName: "arrow.up.circle.fill")
                            .foregroundStyle(Theme.Color.accent)
                    }
                    .padding(Theme.Spacing.md)
                    .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surface))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.top, Theme.Spacing.sm)
    }

    private func startersFor(_ chat: Chat) -> [String] {
        let name = chat.person.displayName
        var lines = ["Привет, \(name)! Как проходит день?"]
        if let interest = chat.person.interests.first {
            lines.append("Вижу, тебе нравится «\(interest.title)» — расскажи, что любишь больше всего?")
        }
        if !chat.person.city.isEmpty {
            lines.append("Ты из \(chat.person.city)? Я тоже рядом — давай познакомимся.")
        }
        return lines
    }

    // MARK: Ввод

    /// Панель ввода как в ВК: слева «+» (файлы до 100 МБ), справа —
    /// переключение голосовое/кружок и кнопка записи.
    private func composer(_ chat: Chat) -> some View {
        HStack(alignment: .bottom, spacing: Theme.Spacing.xs) {
            // «+»: фото или видео в чат, не больше 100 МБ.
            Button {
                showAttach = true
            } label: {
                Image(systemName: "plus.circle")
                    .font(.system(size: 28, weight: .regular))
                    .foregroundStyle(Theme.Color.white)
                    .frame(width: 36, height: 36)
                    .contentShape(Circle())
            }
            .accessibilityLabel("Прикрепить файл")
            .confirmationDialog("Что отправить?", isPresented: $showAttach, titleVisibility: .visible) {
                Button("Фото") { pickerPhoto = true }
                Button("Видео (до 100 МБ)") { pickerVideo = true }
                Button("Отмена", role: .cancel) {}
            }
            .photosPicker(isPresented: $pickerPhoto, selection: $pickedPhoto, matching: .images)
            .photosPicker(isPresented: $pickerVideo, selection: $pickedVideo, matching: .videos)
            .onChange(of: pickedPhoto) { _, item in
                guard let item else { return }
                Task { await attachPhoto(item) }
            }
            .onChange(of: pickedVideo) { _, item in
                guard let item else { return }
                Task { await attachVideo(item) }
            }

            TextField("Сообщение", text: $draft, axis: .vertical)
                .lineLimit(1...5)
                .font(Theme.Font.body)
                .padding(.horizontal, Theme.Spacing.md)
                .padding(.vertical, 9)
                .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Theme.Color.vkSurface))

            if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // Тап по кружку переключает: голосовое ↔ видеокружок.
                Button {
                    recorder.mode = recorder.mode == .voice ? .video : .voice
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                } label: {
                    Image(systemName: recorder.mode == .voice ? "waveform" : "video.circle")
                        .font(.system(size: 24, weight: .regular))
                        .foregroundStyle(Theme.Color.white)
                        .frame(width: 30, height: 36)
                }
                .accessibilityLabel(recorder.mode == .voice ? "Голосовое" : "Видеокружок")

                Button {
                    startVoice()
                } label: {
                    Image(systemName: recorder.mode == .voice ? "mic" : "video.fill")
                        .font(.system(size: 21, weight: .regular))
                        .foregroundStyle(Theme.Color.white)
                        .frame(width: 36, height: 36)
                }
                .accessibilityLabel(recorder.mode == .voice ? "Записать голосовое" : "Записать кружок")
            } else {
                Button {
                    send(draft)
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 32))
                        .foregroundStyle(Theme.Color.white)
                }
                .accessibilityLabel("Отправить")
            }
        }
        .padding(.horizontal, Theme.Spacing.sm)
        .padding(.vertical, Theme.Spacing.xs)
        .background(Theme.Color.background)
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker { result in
                showCamera = false
                handleRecordedVideo(result)
            }
            .ignoresSafeArea()
        }
        .alert("Не получилось прикрепить", isPresented: Binding(
            get: { attachError != nil },
            set: { if !$0 { attachError = nil } }
        )) {
            Button("Понятно", role: .cancel) { attachError = nil }
        } message: {
            Text(attachError ?? "")
        }
    }

    // MARK: Вложения

    private func handleRecordedVideo(_ result: CameraPicker.Result) {
        if let error = result.error {
            attachError = error
            return
        }
        guard let url = result.videoURL else { return }
        guard let data = try? Data(contentsOf: url) else {
            attachError = "Не удалось прочитать видео."
            return
        }
        guard data.count <= MediaStore.maxFileSize else {
            attachError = "Видео больше 100 МБ."
            return
        }
        guard let id = MediaStore.shared.saveVideoFile(data) else {
            attachError = "Не удалось сохранить видео."
            return
        }
        LocalStore.shared.sendMedia(.video, mediaID: id, duration: MediaStore.shared.duration(of: id), in: chatID)
        session.refreshCounts()
    }

    private func attachPhoto(_ item: PhotosPickerItem) async {
        defer { pickedPhoto = nil }
        guard let data = try? await item.loadTransferable(type: Data.self),
              let image = UIImage(data: data) else {
            attachError = "Не удалось прочитать фото."
            return
        }
        guard let id = MediaStore.shared.savePhoto(image) else {
            attachError = "Файл больше 100 МБ или повреждён."
            return
        }
        LocalStore.shared.sendMedia(.photo, mediaID: id, duration: 0, in: chatID)
        session.refreshCounts()
    }

    private func attachVideo(_ item: PhotosPickerItem) async {
        defer { pickedVideo = nil }
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            attachError = "Не удалось прочитать видео."
            return
        }
        guard data.count <= MediaStore.maxFileSize else {
            attachError = "Видео весит \(data.count / 1024 / 1024) МБ — можно не больше 100 МБ."
            return
        }
        guard let id = MediaStore.shared.saveVideoFile(data) else {
            attachError = "Не удалось сохранить видео."
            return
        }
        let duration = MediaStore.shared.duration(of: id)
        LocalStore.shared.sendMedia(.video, mediaID: id, duration: duration, in: chatID)
        session.refreshCounts()
    }

    private func send(_ text: String) {
        LocalStore.shared.send(text, in: chatID)
        draft = ""
        session.refreshCounts()
    }

    /// Пока человек не ответил — писать нельзя. Одна попытка, как в ВК.
    private func awaitingReplyBar(_ chat: Chat) -> some View {
        VStack(spacing: Theme.Spacing.xs) {
            HStack(spacing: Theme.Spacing.xs) {
                Image(systemName: "hourglass")
                    .foregroundStyle(Theme.Color.warning)
                Text("Ждём ответа. Чат откроется, когда \(chat.person.displayName) ответит.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer()
                Button("Профиль") { showProfile = true }
                    .font(Theme.Font.captionBold)
                    .foregroundStyle(Theme.Color.accent)
            }
        }
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.vertical, Theme.Spacing.sm)
        .background(Theme.Color.surface)
    }

    /// Панель записи: таймер, отмена и отправка.
    private var recordingBar: some View {
        HStack(spacing: Theme.Spacing.sm) {
            Circle().fill(Theme.Color.danger).frame(width: 10, height: 10)
            Text(String(format: "%0.1f с", recorder.seconds))
                .font(.system(size: 15, weight: .semibold, design: .monospaced))
                .foregroundStyle(Theme.Color.textPrimary)
            Spacer()
            Button("Отмена") { recorder.cancel() }
                .font(Theme.Font.captionBold)
                .foregroundStyle(Theme.Color.textSecondary)
            Button {
                stopRecording()
            } label: {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 32))
                    .foregroundStyle(Theme.Color.accent)
            }
            .accessibilityLabel("Отправить запись")
        }
        .padding(.horizontal, Theme.Spacing.md)
        .padding(.vertical, Theme.Spacing.xs)
        .background(Theme.Color.surface)
    }

    private func startVoice() {
        if recorder.mode == .video {
            // Видеокружок снимаем системной камерой — как в ВК.
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                showCamera = true
            } else {
                pickerVideo = true
            }
            return
        }
        recorder.startVoice()
    }

    private func stopRecording() {
        let kind: MessageKind = recorder.mode == .video ? .video : .voice
        guard let result = recorder.stopVoice() else { return }
        LocalStore.shared.sendMedia(kind, mediaID: result.id, duration: result.duration, in: chatID)
        session.refreshCounts()
    }
}

/// Системная камера: снимает видео для кружка (до 60 секунд).
struct CameraPicker: UIViewControllerRepresentable {
    struct Result {
        var videoURL: URL?
        var error: String?
    }

    var onFinish: (Result) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.mediaTypes = ["public.movie"]
        picker.videoQuality = .typeMedium
        picker.videoMaximumDuration = 60
        picker.cameraDevice = .front
        picker.allowsEditing = false
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        private let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            let url = info[.mediaURL] as? URL
            parent.onFinish(Result(videoURL: url, error: url == nil ? "Камера не вернула видео." : nil))
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.onFinish(Result(videoURL: nil, error: nil))
        }
    }
}

/// Пузырь сообщения: мои справа с градиентом, чужие слева с аватаром.
struct MessageBubble: View {
    let message: ChatMessage
    let avatarID: String?

    private var isMine: Bool { message.senderID == "me" }

    var body: some View {
        HStack(alignment: .bottom, spacing: Theme.Spacing.xs) {
            if isMine { Spacer(minLength: 60) }

            if !isMine {
                AvatarView(photoID: avatarID, name: "?", size: 28)
            }

            VStack(alignment: isMine ? .trailing : .leading, spacing: 3) {
                if message.kind == .voice, let mediaID = message.mediaID {
                    VoiceBubble(mediaID: mediaID, duration: message.duration ?? 0, isMine: isMine)
                } else if message.kind == .video, let mediaID = message.mediaID {
                    MediaVideoBubble(mediaID: mediaID, isCircle: (message.duration ?? 0) <= 61)
                } else if message.kind == .photo, let mediaID = message.mediaID {
                    MediaPhotoBubble(mediaID: mediaID)
                } else {
                Text(message.text)
                    .font(Theme.Font.body)
                    .foregroundStyle(isMine ? .white : Theme.Color.textPrimary)
                    .padding(.horizontal, Theme.Spacing.md)
                    .padding(.vertical, 10)
                    .background(
                        Group {
                            if isMine {
                                Theme.Color.accentGradient
                            } else {
                                Theme.Color.surfaceElevated
                            }
                        }
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
                Text(message.createdAt.formatted(date: .omitted, time: .shortened))
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
                    .padding(.horizontal, 4)
            }

            if !isMine { Spacer(minLength: 60) }
        }
    }
}

/// Голосовое сообщение: кнопка «плей» и длительность. Плеер — AVPlayer.
struct VoiceBubble: View {
    let mediaID: String
    let duration: Double
    let isMine: Bool
    @State private var player: AVAudioPlayer?
    @State private var playing = false
    @State private var progress: Double = 0
    @State private var timer: Timer?

    var body: some View {
        HStack(spacing: Theme.Spacing.xs) {
            Button {
                toggle()
            } label: {
                Image(systemName: playing ? "pause.fill" : "play.fill")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(isMine ? .white : Theme.Color.accent)
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(isMine ? .white.opacity(0.22) : Theme.Color.surface))
            }
            Waveform(progress: progress)
                .frame(width: 96, height: 22)
            Text(String(format: "%0.0f:%02.0f", duration / 60, duration.truncatingRemainder(dividingBy: 60)))
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(isMine ? .white.opacity(0.85) : Theme.Color.textSecondary)
        }
        .padding(.horizontal, Theme.Spacing.sm)
        .padding(.vertical, 8)
        .background(
            Group { isMine ? Theme.Color.accentGradient : LinearGradient(colors: [Theme.Color.surfaceElevated], startPoint: .top, endPoint: .bottom) }
        )
        .clipShape(Capsule())
        .onDisappear { stop() }
    }

    private func toggle() {
        if playing { stop(); return }
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        guard let url = MediaStore.shared.url(mediaID), let audio = try? AVAudioPlayer(contentsOf: url) else { return }
        player = audio
        audio.play()
        playing = true
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
            Task { @MainActor in
                guard let player else { return }
                progress = player.duration > 0 ? player.currentTime / player.duration : 0
                if !player.isPlaying { stop() }
            }
        }
    }

    private func stop() {
        player?.stop()
        player = nil
        playing = false
        progress = 0
        timer?.invalidate()
    }
}

/// Простая «волна» прогресса воспроизведения.
struct Waveform: View {
    let progress: Double
    var body: some View {
        GeometryReader { proxy in
            HStack(alignment: .center, spacing: 2) {
                ForEach(0..<18, id: \.self) { index in
                    let played = Double(index) / 18 <= progress
                    Capsule()
                        .fill(played ? Theme.Color.accent : Theme.Color.textSecondary.opacity(0.45))
                        .frame(width: 3, height: CGFloat(6 + (index * 7) % 14))
                }
            }
            .frame(maxHeight: .infinity)
        }
    }
}

/// Фото в чате: картинка с скруглением, тап — на весь экран.
struct MediaPhotoBubble: View {
    let mediaID: String
    @State private var full = false

    var body: some View {
        Group {
            if let image = MediaStore.shared.image(mediaID) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(maxWidth: 220, maxHeight: 260)
                    .clipped()
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .onTapGesture { full = true }
            } else {
                Label("Фото", systemImage: "photo")
                    .font(Theme.Font.caption)
                    .padding(.horizontal, Theme.Spacing.md)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 16).fill(Theme.Color.surfaceElevated))
            }
        }
        .fullScreenCover(isPresented: $full) {
            ZStack {
                Color.black.ignoresSafeArea()
                if let image = MediaStore.shared.image(mediaID) {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                }
                VStack {
                    HStack {
                        Spacer()
                        Button {
                            full = false
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 30))
                                .foregroundStyle(.white.opacity(0.9))
                        }
                    }
                    .padding()
                    Spacer()
                }
            }
        }
    }
}

/// Видео в чате: если короткое (до 60 с) — кружок, иначе прямоугольник с плеером.
struct MediaVideoBubble: View {
    let mediaID: String
    var isCircle = true
    @State private var playing = false

    var body: some View {
        ZStack {
            if let url = MediaStore.shared.url(mediaID) {
                VideoPlayerView(url: url, playing: $playing)
                    .frame(width: isCircle ? 200 : 220, height: isCircle ? 200 : 260)
                    .clipShape(isCircle ? AnyShape(Circle()) : AnyShape(RoundedRectangle(cornerRadius: 16, style: .continuous)))
                if !playing {
                    Image(systemName: "play.circle.fill")
                        .font(.system(size: 46))
                        .foregroundStyle(.white.opacity(0.9))
                        .shadow(radius: 6)
                }
            } else {
                Label("Видео", systemImage: "video")
                    .font(Theme.Font.caption)
                    .padding(.horizontal, Theme.Spacing.md)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(Theme.Color.surfaceElevated))
            }
        }
        .onTapGesture { playing.toggle() }
    }
}

/// Небольшой AVPlayer-вью без элементов управления: тап по кружку — плей/пауза.
struct VideoPlayerView: UIViewRepresentable {
    let url: URL
    @Binding var playing: Bool

    func makeUIView(context: Context) -> PlayerUIView {
        let view = PlayerUIView()
        view.set(url: url)
        return view
    }

    func updateUIView(_ uiView: PlayerUIView, context: Context) {
        uiView.setPlaying(playing)
    }

    final class PlayerUIView: UIView {
        private let playerLayer = AVPlayerLayer()
        private var player: AVPlayer?

        override init(frame: CGRect) {
            super.init(frame: frame)
            backgroundColor = .black
            playerLayer.videoGravity = .resizeAspectFill
            layer.addSublayer(playerLayer)
        }

        required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

        override func layoutSubviews() {
            super.layoutSubviews()
            playerLayer.frame = bounds
        }

        func set(url: URL) {
            player = AVPlayer(url: url)
            playerLayer.player = player
        }

        func setPlaying(_ playing: Bool) {
            if playing {
                player?.play()
                NotificationCenter.default.addObserver(
                    forName: .AVPlayerItemDidPlayToEndTime,
                    object: player?.currentItem,
                    queue: .main
                ) { [weak self] _ in
                    self?.player?.seek(to: .zero)
                }
            } else {
                player?.pause()
            }
        }
    }
}

/// Любая форма для clipShape — чтобы один и тот же код давал круг и прямоугольник.
struct AnyShape: Shape {
    private let pathBuilder: (CGRect) -> Path

    init<S: Shape>(_ shape: S) {
        pathBuilder = { shape.path(in: $0) }
    }

    func path(in rect: CGRect) -> Path { pathBuilder(rect) }
}
