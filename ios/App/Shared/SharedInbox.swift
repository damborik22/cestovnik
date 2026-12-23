import Foundation
import UniformTypeIdentifiers

/// Photos handed over from the share menu. The share extension puts them here
/// and the app picks them up the next time it is open. Used by both targets.
///
/// One folder per photo: Inbox/<time>-<uuid>/<original name>. It is filled
/// under a hidden name first, so the app never sees half a photo.
enum SharedInbox {
    static let group = "group.com.cestovnik.app"

    /// nil when the app was signed without the app group.
    static var folder: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appendingPathComponent("Inbox", isDirectory: true)
    }

    static func add(_ source: URL, type: UTType, name: String?) throws {
        guard let folder else { throw CocoaError(.fileNoSuchFile) }
        let fm = FileManager.default
        let id = "\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString.lowercased())"
        let part = folder.appendingPathComponent(".part-\(id)", isDirectory: true)
        try fm.createDirectory(at: part, withIntermediateDirectories: true)
        do {
            try fm.copyItem(at: source, to: part.appendingPathComponent(fileName(name ?? source.lastPathComponent, type)))
            try fm.moveItem(at: part, to: folder.appendingPathComponent(id, isDirectory: true))
        } catch {
            try? fm.removeItem(at: part)
            throw error
        }
    }

    /// Leftovers of a share that was interrupted.
    static func removeUnfinished() {
        guard let folder, let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return }
        for name in names where name.hasPrefix(".part-") {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    /// Ids of finished photos, oldest first.
    static func ids() -> [String] {
        guard let folder, let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return [] }
        return names.filter(isId).sorted()
    }

    static func file(_ id: String) -> URL? {
        guard isId(id), let item = folder?.appendingPathComponent(id, isDirectory: true),
              let name = try? FileManager.default.contentsOfDirectory(atPath: item.path).first else { return nil }
        return item.appendingPathComponent(name)
    }

    static func remove(_ id: String) {
        guard isId(id), let folder else { return }
        try? FileManager.default.removeItem(at: folder.appendingPathComponent(id, isDirectory: true))
    }

    private static func isId(_ text: String) -> Bool {
        text.range(of: "\\A[0-9]{1,20}-[0-9a-f-]{36}\\z", options: .regularExpression) != nil
    }

    private static func fileName(_ name: String, _ type: UTType) -> String {
        let base = ((name as NSString).lastPathComponent as NSString).deletingPathExtension
            .replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: CharacterSet(charactersIn: "."))
        return "\(base.isEmpty ? "photo" : String(base.prefix(80))).\(type.preferredFilenameExtension ?? "bin")"
    }
}

/// Picks the still image out of what a photo offers. A Live Photo also offers
/// its video, which is never asked for.
enum StillImage {
    /// Formats a web view can show, preferred when a photo comes in several.
    /// HEIC first: a JPEG offered next to it is a copy the phone would make,
    /// several times bigger and no better.
    /// Anything else (RAW, TIFF) is kept as it is, with a preview.
    private static let shownTypes: [UTType] = {
        let common: [UTType] = [.jpeg, .png, .webP, .gif]
        if #available(iOS 17, *) { return [.heic, .heif] + common }
        return common // iOS 16 web views can't show HEIC
    }()

    static func type(among identifiers: [String]) -> UTType? {
        let types = identifiers.compactMap { UTType($0) }
        return shownTypes.first { types.contains($0) } ?? types.first { $0.conforms(to: .image) }
    }
}
