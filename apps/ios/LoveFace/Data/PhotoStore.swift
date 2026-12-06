import UIKit

/// Хранилище фотографий анкеты: файлы в Application Support, JPEG.
/// Для приложения без сервера это основной способ хранения.
final class PhotoStore {
    static let shared = PhotoStore()

    private let directory: URL
    private let cache = NSCache<NSString, UIImage>()

    private init() {
        let base = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("LoveFace/Photos", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        directory = base
    }

    private func url(_ id: String) -> URL { directory.appendingPathComponent("\(id).jpg") }

    /// Сохраняет фото с ограничением по размеру (как в приложениях знакомств —
    /// большие фото грузятся долго и занимают место).
    @discardableResult
    func save(_ image: UIImage, maxSide: CGFloat = 1280) -> String? {
        let resized = image.resized(maxSide: maxSide)
        guard let data = resized.jpegData(compressionQuality: 0.82) else { return nil }
        let id = UUID().uuidString
        do {
            try data.write(to: url(id), options: .atomic)
            cache.setObject(resized, forKey: id as NSString)
            return id
        } catch {
            return nil
        }
    }

    func image(_ id: String) -> UIImage? {
        if let cached = cache.object(forKey: id as NSString) { return cached }
        guard let data = try? Data(contentsOf: url(id)), let image = UIImage(data: data) else { return nil }
        cache.setObject(image, forKey: id as NSString)
        return image
    }

    func delete(_ id: String) {
        try? FileManager.default.removeItem(at: url(id))
        cache.removeObject(forKey: id as NSString)
    }

    func deleteAll() {
        try? FileManager.default.removeItem(at: directory)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        cache.removeAllObjects()
    }
}

extension UIImage {
    /// Пропорциональное уменьшение до maxSide по длинной стороне + поворот по EXIF.
    func resized(maxSide: CGFloat) -> UIImage {
        let fixed = normalizedOrientation
        let longest = max(fixed.size.width, fixed.size.height)
        guard longest > maxSide else { return fixed }
        let scale = maxSide / longest
        let size = CGSize(width: fixed.size.width * scale, height: fixed.size.height * scale)
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { _ in fixed.draw(in: CGRect(origin: .zero, size: size)) }
    }

    var normalizedOrientation: UIImage {
        guard imageOrientation != .up else { return self }
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { _ in draw(in: CGRect(origin: .zero, size: size)) }
    }
}
