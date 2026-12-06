import AVFoundation
import UIKit
import Observation

/// Запись голосовых сообщений и видеокружков, хранение файлов.
@Observable
final class MediaRecorder: NSObject, AVAudioRecorderDelegate {
    enum Mode { case voice, video }

    var isRecording = false
    var mode: Mode = .voice
    var seconds: Double = 0

    private var audioRecorder: AVAudioRecorder?
    private var timer: Timer?
    private var startedAt: Date?
    private var currentFile: URL?

    // MARK: Голосовое

    func startVoice() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playAndRecord, options: [.defaultToSpeaker, .allowBluetooth])
        try? session.setActive(true)

        let url = MediaStore.shared.mediaURL(extension: "m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 44_100,
            AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
        ]
        guard let recorder = try? AVAudioRecorder(url: url, settings: settings) else { return }
        recorder.delegate = self
        recorder.record()
        audioRecorder = recorder
        currentFile = url
        mode = .voice
        begin()
    }

    /// Стоп и сохранение. Возвращает (id, длительность) или nil, если слишком коротко.
    func stopVoice() -> (id: String, duration: Double)? {
        timer?.invalidate()
        audioRecorder?.stop()
        audioRecorder = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)

        guard let file = currentFile, seconds >= 0.6 else {
            if let file = currentFile { try? FileManager.default.removeItem(at: file) }
            currentFile = nil
            return nil
        }
        currentFile = nil
        let id = file.deletingPathExtension().lastPathComponent
        return (id, max(seconds, 1))
    }

    func cancel() {
        timer?.invalidate()
        audioRecorder?.stop()
        audioRecorder = nil
        isRecording = false
        if let file = currentFile { try? FileManager.default.removeItem(at: file) }
        currentFile = nil
        seconds = 0
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func begin() {
        seconds = 0
        startedAt = Date()
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            guard let self, let startedAt = self.startedAt else { return }
            self.seconds = Date().timeIntervalSince(startedAt)
        }
    }

    func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        if !flag { cancel() }
    }
}

/// Файлы медиа в Application Support.
final class MediaStore {
    static let shared = MediaStore()

    /// Потолок на файл — 100 МБ, как просили.
    static let maxFileSize = 100 * 1024 * 1024

    private let directory: URL

    private init() {
        directory = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("LoveFace/Media", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    func mediaURL(extension ext: String) -> URL {
        directory.appendingPathComponent("\(UUID().uuidString).\(ext)")
    }

    func url(_ id: String) -> URL? {
        guard !id.isEmpty else { return nil }
        // Ищем файл с любым расширением (m4a/mp4/mov/jpg/png).
        for ext in ["m4a", "mp4", "mov", "jpg", "png"] {
            let candidate = directory.appendingPathComponent("\(id).\(ext)")
            if FileManager.default.fileExists(atPath: candidate.path) { return candidate }
        }
        return nil
    }

    func saveVideo(_ data: Data) -> String? {
        guard data.count <= Self.maxFileSize else { return nil }
        let id = UUID().uuidString
        let url = directory.appendingPathComponent("\(id).mp4")
        do {
            try data.write(to: url, options: .atomic)
            return id
        } catch {
            return nil
        }
    }

    /// Фото из «плюса»: сохраняем как изображение и возвращаем id.
    func savePhoto(_ image: UIImage) -> String? {
        let downscaled = image.resized(maxSide: 1600)
        guard let data = downscaled.jpegData(compressionQuality: 0.82),
              data.count <= Self.maxFileSize else { return nil }
        let id = UUID().uuidString
        let url = directory.appendingPathComponent("\(id).jpg")
        do {
            try data.write(to: url, options: .atomic)
            return id
        } catch {
            return nil
        }
    }

    func image(_ id: String) -> UIImage? {
        guard let url = url(id) else { return nil }
        return UIImage(contentsOfFile: url.path)
    }

    /// Видео из «плюса»: сохраняем байты и отдаём id.
    func saveVideoFile(_ data: Data) -> String? { saveVideo(data) }

    func fileSize(_ id: String) -> Int? {
        guard let url = url(id) else { return nil }
        let values = try? url.resourceValues(forKeys: [.fileSizeKey])
        return values?.fileSize
    }

    func duration(of id: String) -> Double {
        guard let url = url(id) else { return 0 }
        let asset = AVURLAsset(url: url)
        return CMTimeGetSeconds(asset.duration)
    }
}

