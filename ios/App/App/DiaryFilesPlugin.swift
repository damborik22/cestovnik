import Capacitor
import CoreLocation
import Foundation
import ImageIO
import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import zlib

/// Files of the diary on the phone: original photos, the offline map, a copy
/// of the diary's text records, plus the system photo picker and share sheet.
///
/// Folders (all inside the app's own container, no permission needed):
///   Application Support/Diary/photos   originals, part of the iPhone backup
///   Application Support/Diary/diary.json  copy of places and photo records
///   Application Support/Map            offline map, left out of the backup
///   tmp/staging                        half-written files, emptied at launch
///
/// The web side only ever passes plain file names, which are checked here, so
/// nothing outside these folders can be reached.
@objc(DiaryFilesPlugin)
public class DiaryFilesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DiaryFilesPlugin"
    public let jsName = "DiaryFiles"
    public let pluginMethods: [CAPPluginMethod] = {
        var methods: [CAPPluginMethod] = [
            .init(name: "info", returnType: CAPPluginReturnPromise),
            .init(name: "append", returnType: CAPPluginReturnPromise),
            .init(name: "appendPhoto", returnType: CAPPluginReturnPromise),
            .init(name: "commit", returnType: CAPPluginReturnPromise),
            .init(name: "discard", returnType: CAPPluginReturnPromise),
            .init(name: "stat", returnType: CAPPluginReturnPromise),
            .init(name: "checksum", returnType: CAPPluginReturnPromise),
            .init(name: "remove", returnType: CAPPluginReturnPromise),
            .init(name: "usage", returnType: CAPPluginReturnPromise),
            .init(name: "list", returnType: CAPPluginReturnPromise),
            .init(name: "writeDiary", returnType: CAPPluginReturnPromise),
            .init(name: "readDiary", returnType: CAPPluginReturnPromise),
            .init(name: "pickPhotos", returnType: CAPPluginReturnCallback),
            .init(name: "albums", returnType: CAPPluginReturnPromise),
            .init(name: "importAlbum", returnType: CAPPluginReturnCallback),
            .init(name: "cancelAlbum", returnType: CAPPluginReturnPromise),
            .init(name: "openSettings", returnType: CAPPluginReturnPromise),
            .init(name: "sharedIds", returnType: CAPPluginReturnPromise),
            .init(name: "takeShared", returnType: CAPPluginReturnCallback),
            .init(name: "removeShared", returnType: CAPPluginReturnPromise),
            .init(name: "share", returnType: CAPPluginReturnPromise),
            .init(name: "pickBackup", returnType: CAPPluginReturnPromise),
            .init(name: "openBackup", returnType: CAPPluginReturnPromise),
            .init(name: "readBackup", returnType: CAPPluginReturnPromise),
            .init(name: "extractBackup", returnType: CAPPluginReturnPromise),
            .init(name: "closeBackup", returnType: CAPPluginReturnPromise),
            .init(name: "mapSize", returnType: CAPPluginReturnPromise),
            .init(name: "mapAppend", returnType: CAPPluginReturnPromise),
            .init(name: "mapFetch", returnType: CAPPluginReturnPromise),
            .init(name: "mapRead", returnType: CAPPluginReturnPromise),
            .init(name: "mapTruncate", returnType: CAPPluginReturnPromise),
            .init(name: "mapDelete", returnType: CAPPluginReturnPromise)
        ]
        #if DEBUG
        methods.append(.init(name: "testImport", returnType: CAPPluginReturnPromise))
        methods.append(.init(name: "testAlbum", returnType: CAPPluginReturnPromise))
        methods.append(.init(name: "testShare", returnType: CAPPluginReturnPromise))
        methods.append(.init(name: "testBackup", returnType: CAPPluginReturnPromise))
        methods.append(.init(name: "testReport", returnType: CAPPluginReturnPromise))
        #endif
        return methods
    }()

    /// The only site the offline map may be downloaded from.
    private static let mapHost = "damborik22.github.io"
    private static let thumbPixels = 480

    private let fm = FileManager.default
    private let io = DispatchQueue(label: "diary.files")
    private let mapIO = DispatchQueue(label: "diary.map")
    private let backupIO = DispatchQueue(label: "diary.backup")
    private var pickCall: CAPPluginCall?
    private var backupCall: CAPPluginCall?
    private var albumImport: AlbumImport? // only touched on the main queue
    private var importingAlbum = false // only touched on backupIO, for keepAwake
    private var backups: [String: ChosenBackup] = [:] // only touched on backupIO
    private lazy var session = URLSession(configuration: .ephemeral)

    private lazy var support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    private lazy var diary = support.appendingPathComponent("Diary", isDirectory: true)
    private lazy var photos = diary.appendingPathComponent("photos", isDirectory: true)
    private lazy var snapshot = diary.appendingPathComponent("diary.json")
    private lazy var mapFolder = support.appendingPathComponent("Map", isDirectory: true)
    private lazy var mapFile = mapFolder.appendingPathComponent("cz.pmtiles")
    private lazy var staging = fm.temporaryDirectory.appendingPathComponent("staging", isDirectory: true)

    override public func load() {
        // touch the lazy values here, before several queues can use them
        _ = (snapshot, mapFile, session)
        try? fm.removeItem(at: staging)
        do {
            try prepareFolders()
        } catch {
            CAPLog.print("DiaryFiles: cannot create folders", error)
        }
    }

    private func prepareFolders() throws {
        for folder in [photos, mapFolder, staging] {
            try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        // the map can be downloaded again: keep it out of the iCloud backup
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var folder = mapFolder
        try folder.setResourceValues(values)
    }

    // MARK: - Helpers

    private struct FileError: LocalizedError {
        let text: String
        init(_ text: String) { self.text = text }
        var errorDescription: String? { text }
    }

    /// Runs `work` on a queue and answers the call with its result or error.
    private func run(_ call: CAPPluginCall, on queue: DispatchQueue, _ work: @escaping () throws -> [String: Any]) {
        queue.async {
            autoreleasepool {
                do {
                    call.resolve(try work())
                } catch {
                    self.fail(call, error)
                }
            }
        }
    }

    private func fail(_ call: CAPPluginCall, _ error: Error) {
        call.reject(Self.describe(error), nil, error)
    }

    /// "quota" tells the web side to show its "storage is full" message.
    private static func describe(_ error: Error) -> String {
        var current: NSError? = error as NSError
        while let e = current {
            if (e.domain == NSCocoaErrorDomain && e.code == NSFileWriteOutOfSpaceError)
                || (e.domain == NSPOSIXErrorDomain && e.code == Int(ENOSPC)) {
                return "quota: the phone is full"
            }
            current = e.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        return error.localizedDescription
    }

    /// A plain name such as "3f2a-….heic"; anything with a path is refused.
    private func name(_ call: CAPPluginCall, _ key: String) throws -> String {
        guard let value = call.getString(key),
              value.range(of: "\\A[A-Za-z0-9][A-Za-z0-9_-]{0,99}\\.[a-z0-9]{1,5}\\z", options: .regularExpression) != nil else {
            throw FileError("bad file name")
        }
        return value
    }

    private func stagedURL(_ call: CAPPluginCall, _ key: String = "file") throws -> URL {
        staging.appendingPathComponent(try name(call, key))
    }

    private func photoURL(_ call: CAPPluginCall, _ key: String = "photo") throws -> URL {
        photos.appendingPathComponent(try name(call, key))
    }

    private func bytes(_ call: CAPPluginCall) throws -> Data {
        guard let text = call.getString("data"), let data = Data(base64Encoded: text) else {
            throw FileError("bad data")
        }
        return data
    }

    private func size(_ url: URL) -> Int? {
        guard let attributes = try? fm.attributesOfItem(atPath: url.path) else { return nil }
        return (attributes[.size] as? NSNumber)?.intValue
    }

    /// Writes at `offset`, which must be the current end of the file, so a
    /// repeated or lost piece can never go unnoticed.
    private func append(_ data: Data, to url: URL, at offset: Int) throws {
        if offset == 0 {
            try data.write(to: url)
            return
        }
        guard size(url) == offset else { throw FileError("pieces out of order") }
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: data)
    }

    private func flush(_ url: URL) throws {
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.synchronize()
    }

    /// Calls `body` with the file in pieces of 1 MB.
    private func eachPiece(of url: URL, _ body: (Data) throws -> Void) throws {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        while true {
            let more: Bool = try autoreleasepool {
                guard let data = try handle.read(upToCount: 1 << 20), !data.isEmpty else { return false }
                try body(data)
                return true
            }
            if !more { break }
        }
    }

    // MARK: - Photos and staged files

    /// The folder's path changes with app updates, so the web side asks for it
    /// at every start and never stores it.
    @objc func info(_ call: CAPPluginCall) {
        run(call, on: io) {
            try self.prepareFolders()
            var out: [String: Any] = ["photos": self.photos.path]
            // albums hold HEIC originals, which iOS 16 web views can't show
            if #available(iOS 17, *) { out["albums"] = true }
            return out
        }
    }

    @objc func append(_ call: CAPPluginCall) {
        run(call, on: io) {
            let url = try self.stagedURL(call)
            let data = try self.bytes(call)
            let offset = call.getInt("offset") ?? 0
            try self.append(data, to: url, at: offset)
            return ["size": offset + data.count]
        }
    }

    /// Adds a whole photo to the end of a staged file (building a backup).
    @objc func appendPhoto(_ call: CAPPluginCall) {
        run(call, on: io) {
            let url = try self.stagedURL(call)
            let photo = try self.photoURL(call)
            var offset = call.getInt("offset") ?? 0
            guard offset > 0, self.size(url) == offset else { throw FileError("pieces out of order") }
            let handle = try FileHandle(forWritingTo: url)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try self.eachPiece(of: photo) { data in
                try handle.write(contentsOf: data)
                offset += data.count
            }
            return ["size": offset]
        }
    }

    /// Moves a finished staged file among the photos, after checking its size.
    @objc func commit(_ call: CAPPluginCall) {
        run(call, on: io) {
            let from = try self.stagedURL(call)
            let to = try self.photoURL(call)
            guard let expected = call.getInt("size"), expected > 0, self.size(from) == expected else {
                throw FileError("file is not complete")
            }
            try self.flush(from)
            if self.fm.fileExists(atPath: to.path) {
                _ = try self.fm.replaceItemAt(to, withItemAt: from)
            } else {
                try self.fm.moveItem(at: from, to: to)
            }
            guard self.size(to) == expected else { throw FileError("file is not complete") }
            return ["size": expected]
        }
    }

    @objc func discard(_ call: CAPPluginCall) {
        run(call, on: io) {
            let url = try self.stagedURL(call)
            try? self.fm.removeItem(at: url)
            return [:]
        }
    }

    @objc func stat(_ call: CAPPluginCall) {
        run(call, on: io) {
            ["size": self.size(try self.photoURL(call)) ?? -1]
        }
    }

    @objc func checksum(_ call: CAPPluginCall) {
        run(call, on: io) {
            var crc = zlib.crc32(0, nil, 0)
            var total = 0
            try self.eachPiece(of: try self.photoURL(call)) { data in
                crc = data.withUnsafeBytes { raw in
                    zlib.crc32(crc, raw.bindMemory(to: Bytef.self).baseAddress, uInt(data.count))
                }
                total += data.count
            }
            return ["crc": Int(crc), "size": total]
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        run(call, on: io) {
            let url = try self.photoURL(call)
            if self.fm.fileExists(atPath: url.path) { try self.fm.removeItem(at: url) }
            return [:]
        }
    }

    /// Space taken by the originals and the offline map.
    @objc func usage(_ call: CAPPluginCall) {
        run(call, on: io) {
            let names = try self.fm.contentsOfDirectory(atPath: self.photos.path)
            let total = names.reduce(0) { $0 + (self.size(self.photos.appendingPathComponent($1)) ?? 0) }
            return ["bytes": total + (self.size(self.mapFile) ?? 0)]
        }
    }

    @objc func list(_ call: CAPPluginCall) {
        run(call, on: io) {
            ["files": try self.fm.contentsOfDirectory(atPath: self.photos.path)]
        }
    }

    // MARK: - Copy of the diary's records

    @objc func writeDiary(_ call: CAPPluginCall) {
        run(call, on: io) {
            guard let text = call.getString("text"), !text.isEmpty else { throw FileError("bad data") }
            try Data(text.utf8).write(to: self.snapshot, options: .atomic)
            return [:]
        }
    }

    @objc func readDiary(_ call: CAPPluginCall) {
        run(call, on: io) {
            guard self.fm.fileExists(atPath: self.snapshot.path) else { return [:] }
            return ["text": try String(contentsOf: self.snapshot, encoding: .utf8)]
        }
    }

    // MARK: - Share sheet

    @objc func share(_ call: CAPPluginCall) {
        let url: URL
        do {
            url = try stagedURL(call)
            guard fm.fileExists(atPath: url.path) else { throw FileError("file is gone") }
        } catch {
            fail(call, error)
            return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("busy")
                return
            }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, completed, _, error in
                if let error { self.fail(call, error) } else { call.resolve(["completed": completed]) }
            }
            sheet.popoverPresentationController?.sourceView = host.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.maxY, width: 0, height: 0)
            host.present(sheet, animated: true)
        }
    }

    // MARK: - Restoring a backup

    /// A backup chosen in the Files app. It is read where it is, never copied.
    private final class ChosenBackup {
        let url: URL
        let coordinator = NSFileCoordinator()
        var handle: FileHandle?
        private let scoped: Bool

        init(_ url: URL) {
            self.url = url
            scoped = url.startAccessingSecurityScopedResource()
        }

        func close() {
            coordinator.cancel() // it may still be waiting for iCloud
            try? handle?.close()
            handle = nil
            if scoped { url.stopAccessingSecurityScopedResource() }
        }
    }

    /// Opens the Files app. Answers with an id and a name for each chosen file.
    @objc func pickBackup(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.backupCall == nil, let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("busy")
                return
            }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.zip], asCopy: false)
            picker.allowsMultipleSelection = true // older backups have several parts
            picker.delegate = self
            picker.presentationController?.delegate = self
            self.backupCall = call
            host.present(picker, animated: true)
        }
    }

    private func finishChoosing(_ urls: [URL]) {
        guard let call = backupCall else { return }
        backupCall = nil
        chosen(urls, call)
    }

    private func chosen(_ urls: [URL], _ call: CAPPluginCall) {
        run(call, on: backupIO) {
            let files = urls.map { url -> [String: Any] in
                let id = UUID().uuidString
                self.backups[id] = ChosenBackup(url)
                // all of them at once; fails for files that aren't in iCloud
                try? self.fm.startDownloadingUbiquitousItem(at: url)
                return ["id": id, "name": url.lastPathComponent]
            }
            self.keepAwake()
            return ["files": files]
        }
    }

    /// A locked phone would stop a long restore or album import.
    private func keepAwake() {
        let busy = !backups.isEmpty || importingAlbum
        DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = busy }
    }

    /// Waits until the file is really on the phone, however long iCloud takes.
    @objc func openBackup(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        guard let backup = backupIO.sync(execute: { backups[id] }) else {
            call.reject("unknown backup")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            var problem: NSError?
            var opened: Result<FileHandle, Error>?
            backup.coordinator.coordinate(readingItemAt: backup.url, options: [], error: &problem) { url in
                opened = Result { try FileHandle(forReadingFrom: url) }
            }
            let outcome = opened ?? .failure(problem ?? FileError("file not available"))
            self.run(call, on: self.backupIO) {
                let handle = try outcome.get()
                guard self.backups[id] === backup else { // closed meanwhile
                    try? handle.close()
                    throw FileError("closed")
                }
                try? backup.handle?.close()
                backup.handle = handle
                return ["size": Int(try handle.seekToEnd())]
            }
        }
    }

    /// The open file, moved to the asked position, and the asked length.
    private func range(_ call: CAPPluginCall) throws -> (FileHandle, Int) {
        guard let handle = backups[call.getString("id") ?? ""]?.handle else { throw FileError("backup is not open") }
        guard let offset = call.getInt("offset"), offset >= 0,
              let length = call.getInt("length"), length >= 0 else { throw FileError("bad range") }
        try handle.seek(toOffset: UInt64(offset))
        return (handle, length)
    }

    /// A small piece: the list of contents, a preview.
    @objc func readBackup(_ call: CAPPluginCall) {
        run(call, on: backupIO) {
            let (handle, length) = try self.range(call)
            guard length <= 16 << 20 else { throw FileError("bad range") }
            let data = try handle.read(upToCount: length) ?? Data()
            return ["data": data.base64EncodedString()]
        }
    }

    /// Copies a photo from the backup to a staged file.
    @objc func extractBackup(_ call: CAPPluginCall) {
        run(call, on: backupIO) {
            let target = try self.stagedURL(call)
            let (source, length) = try self.range(call)
            try self.fm.createDirectory(at: self.staging, withIntermediateDirectories: true)
            try Data().write(to: target)
            let handle = try FileHandle(forWritingTo: target)
            defer { try? handle.close() }
            var crc = zlib.crc32(0, nil, 0)
            var total = 0
            while total < length {
                let more: Bool = try autoreleasepool {
                    guard let data = try source.read(upToCount: min(1 << 20, length - total)), !data.isEmpty else { return false }
                    try handle.write(contentsOf: data)
                    crc = data.withUnsafeBytes { raw in
                        zlib.crc32(crc, raw.bindMemory(to: Bytef.self).baseAddress, uInt(data.count))
                    }
                    total += data.count
                    return true
                }
                if !more { break }
            }
            return ["size": total, "crc": Int(crc)]
        }
    }

    @objc func closeBackup(_ call: CAPPluginCall) {
        run(call, on: backupIO) {
            self.backups.removeValue(forKey: call.getString("id") ?? "")?.close()
            self.keepAwake()
            return [:]
        }
    }

    // MARK: - Offline map

    @objc func mapSize(_ call: CAPPluginCall) {
        run(call, on: mapIO) { ["size": self.size(self.mapFile) ?? 0] }
    }

    /// Moves a map kept by an older version of the app into the file.
    @objc func mapAppend(_ call: CAPPluginCall) {
        run(call, on: mapIO) {
            let data = try self.bytes(call)
            let offset = call.getInt("offset") ?? 0
            try self.append(data, to: self.mapFile, at: offset)
            return ["size": offset + data.count]
        }
    }

    /// Downloads one piece of the map straight to disk and adds it to the file.
    @objc func mapFetch(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), let url = URL(string: text), Self.isMapAddress(url),
              let expected = call.getInt("size"), expected > 0,
              let offset = call.getInt("offset"), offset >= 0 else {
            call.reject("bad map address")
            return
        }
        session.downloadTask(with: url) { file, response, error in
            // the downloaded file is gone once this closure returns
            self.mapIO.sync {
                do {
                    if let error { throw error }
                    guard let file, let http = response as? HTTPURLResponse else { throw FileError("no answer") }
                    guard http.statusCode == 200 else { throw FileError("HTTP \(http.statusCode)") }
                    guard let final = http.url, Self.isMapAddress(final) else { throw FileError("bad map address") }
                    guard self.size(file) == expected else { throw FileError("short-read") }
                    try self.append(try Data(contentsOf: file, options: .mappedIfSafe), to: self.mapFile, at: offset)
                    call.resolve(["size": offset + expected])
                } catch {
                    self.fail(call, error)
                }
            }
        }.resume()
    }

    private static func isMapAddress(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == mapHost
    }

    /// A few kilobytes of the map for one tile. Small, so base64 is fine here.
    @objc func mapRead(_ call: CAPPluginCall) {
        run(call, on: mapIO) {
            guard let offset = call.getInt("offset"), offset >= 0,
                  let length = call.getInt("length"), length > 0, length <= 16 << 20 else { throw FileError("bad range") }
            let handle = try FileHandle(forReadingFrom: self.mapFile)
            defer { try? handle.close() }
            try handle.seek(toOffset: UInt64(offset))
            let data = try handle.read(upToCount: length) ?? Data()
            return ["data": data.base64EncodedString()]
        }
    }

    /// Cuts off a piece that was only partly written.
    @objc func mapTruncate(_ call: CAPPluginCall) {
        run(call, on: mapIO) {
            guard let size = call.getInt("size"), size >= 0, size <= (self.size(self.mapFile) ?? 0) else { throw FileError("bad size") }
            let handle = try FileHandle(forWritingTo: self.mapFile)
            defer { try? handle.close() }
            try handle.truncate(atOffset: UInt64(size))
            return ["size": size]
        }
    }

    @objc func mapDelete(_ call: CAPPluginCall) {
        run(call, on: mapIO) {
            if self.fm.fileExists(atPath: self.mapFile.path) { try self.fm.removeItem(at: self.mapFile) }
            return [:]
        }
    }

    // MARK: - Photo picker

    /// Opens the system photo picker. It runs outside the app, so no access to
    /// the photo library is needed. Answers once per photo, then `done`.
    @objc func pickPhotos(_ call: CAPPluginCall) {
        call.keepAlive = true
        DispatchQueue.main.async {
            guard self.pickCall == nil, let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.keepAlive = false
                call.reject("busy")
                self.bridge?.releaseCall(call)
                return
            }
            var config = PHPickerConfiguration()
            config.filter = .images
            config.selectionLimit = 0
            if #available(iOS 17, *) {
                config.preferredAssetRepresentationMode = .current // the file as it is, usually HEIC
            } else {
                config.preferredAssetRepresentationMode = .compatible // iOS 16 web views can't show HEIC
            }
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            picker.presentationController?.delegate = self
            self.pickCall = call
            host.present(picker, animated: true)
        }
    }

    private func finishPicking(_ call: CAPPluginCall, failed: Int) {
        call.keepAlive = false
        call.resolve(["done": true, "failed": failed])
        bridge?.releaseCall(call)
    }

    /// One photo at a time, so memory use stays flat however many were picked.
    private func importNext(_ results: ArraySlice<PHPickerResult>, total: Int, failed: Int, call: CAPPluginCall) {
        guard let result = results.first else {
            finishPicking(call, failed: failed)
            return
        }
        let rest = results.dropFirst()
        let provider = result.itemProvider
        guard let type = StillImage.type(among: provider.registeredTypeIdentifiers) else {
            importNext(rest, total: total, failed: failed + 1, call: call)
            return
        }
        // Asks for the still image only. The video half of a Live Photo is a
        // separate file which is never requested, so it is never copied.
        provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
            var failures = failed
            self.io.sync {
                autoreleasepool {
                    do {
                        guard let url else { throw error ?? FileError("photo not available") }
                        var photo = try self.importImage(at: url, type: type, suggestedName: provider.suggestedName)
                        photo["index"] = total - results.count + 1
                        photo["total"] = total
                        call.resolve(photo)
                    } catch {
                        CAPLog.print("DiaryFiles: photo import failed", error)
                        failures += 1
                    }
                }
            }
            DispatchQueue.main.async {
                self.importNext(rest, total: total, failed: failures, call: call)
            }
        }
    }

    /// Copies the image into staging byte for byte and reads its details.
    private func importImage(at url: URL, type: UTType, suggestedName: String?) throws -> [String: Any] {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { throw FileError("not an image") }
        let ext = type == .jpeg ? "jpg" : (type.preferredFilenameExtension?.lowercased() ?? "bin")
        let file = "\(UUID().uuidString.lowercased()).\(ext)"
        let target = staging.appendingPathComponent(file)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        try fm.copyItem(at: url, to: target)
        guard let bytes = size(target), bytes > 0 else {
            try? fm.removeItem(at: target)
            throw FileError("photo is empty")
        }
        let base = (suggestedName as NSString?)?.deletingPathExtension ?? "photo"
        var out = Self.details(of: source)
        out["file"] = file
        out["name"] = "\(base).\(ext)"
        out["type"] = type.preferredMIMEType ?? "application/octet-stream"
        out["size"] = bytes
        return out
    }

    /// Date taken (local time, as the camera wrote it), position, size, preview.
    static func details(of source: CGImageSource) -> [String: Any] {
        var out: [String: Any] = [:]
        let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
        let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
        let tiff = props[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
        let gps = props[kCGImagePropertyGPSDictionary] as? [CFString: Any] ?? [:]

        if let date = (exif[kCGImagePropertyExifDateTimeOriginal] ?? exif[kCGImagePropertyExifDateTimeDigitized]
            ?? tiff[kCGImagePropertyTIFFDateTime]) as? String {
            out["dateTime"] = date
        }
        if let lat = (gps[kCGImagePropertyGPSLatitude] as? NSNumber)?.doubleValue,
           let lon = (gps[kCGImagePropertyGPSLongitude] as? NSNumber)?.doubleValue,
           lat.isFinite, lon.isFinite, lat != 0 || lon != 0 {
            out["lat"] = (gps[kCGImagePropertyGPSLatitudeRef] as? String) == "S" ? -abs(lat) : lat
            out["lon"] = (gps[kCGImagePropertyGPSLongitudeRef] as? String) == "W" ? -abs(lon) : lon
        }
        if let width = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
           let height = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue {
            let turned = ((props[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1) >= 5
            out["width"] = turned ? height : width
            out["height"] = turned ? width : height
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: thumbPixels
        ]
        if let small = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
           let jpeg = UIImage(cgImage: small).jpegData(compressionQuality: 0.8) {
            out["thumb"] = jpeg.base64EncodedString()
        }
        return out
    }

    // MARK: - Whole albums

    /// The system picker has no "select all" and can't be given one, so whole
    /// albums are read from the photo library. That needs the user's
    /// permission, which is asked for here and nowhere else.
    private final class AlbumImport {
        let call: CAPPluginCall
        let assets: PHFetchResult<PHAsset>
        var failed = 0
        init(call: CAPPluginCall, assets: PHFetchResult<PHAsset>) {
            self.call = call
            self.assets = assets
        }
    }

    private static func images(in album: PHAssetCollection) -> PHFetchResult<PHAsset> {
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        return PHAsset.fetchAssets(in: album, options: options)
    }

    /// Favourites and the user's albums, with the number of photos in each.
    /// The whole library is left out on purpose: it would not fit twice.
    @objc func albums(_ call: CAPPluginCall) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            guard status == .authorized else {
                // with access to chosen photos only, iOS hides all albums
                call.resolve(["access": status == .limited ? "limited" : "denied", "albums": [[String: Any]]()])
                return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                var list: [[String: Any]] = []
                let add = { (album: PHAssetCollection) in
                    let count = Self.images(in: album).count
                    if count > 0 {
                        list.append(["id": album.localIdentifier, "title": album.localizedTitle ?? "", "count": count])
                    }
                }
                PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: .smartAlbumFavorites, options: nil)
                    .enumerateObjects { album, _, _ in add(album) }
                PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
                    .enumerateObjects { album, _, _ in add(album) }
                call.resolve(["access": "all", "albums": list])
            }
        }
    }

    /// Imports every photo of an album like picked ones: answers once per
    /// photo, then `done`.
    @objc func importAlbum(_ call: CAPPluginCall) {
        // asking for an album without permission would show iOS's own question
        guard PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized,
              let id = call.getString("id"),
              let album = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil).firstObject else {
            call.reject("album not available")
            return
        }
        call.keepAlive = true
        let job = AlbumImport(call: call, assets: Self.images(in: album))
        DispatchQueue.main.async {
            guard self.albumImport == nil else {
                call.keepAlive = false
                call.reject("busy")
                self.bridge?.releaseCall(call)
                return
            }
            self.albumImport = job
            self.setImportingAlbum(true)
            self.importNext(job, 0)
        }
    }

    /// Ends the import at once. A photo still coming from iCloud can't be
    /// stopped, it is thrown away when it arrives.
    @objc func cancelAlbum(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let job = self.albumImport { self.finishAlbum(job) }
            call.resolve()
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    /// PhotoKit has its own errors for a full phone, so the space is checked too.
    private func isFull() -> Bool {
        let values = try? support.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        guard let free = values?.volumeAvailableCapacityForImportantUsage else { return false }
        return free < 50_000_000
    }

    private func setImportingAlbum(_ on: Bool) {
        backupIO.async {
            self.importingAlbum = on
            self.keepAwake()
        }
    }

    private func finishAlbum(_ job: AlbumImport, error: Error? = nil) {
        albumImport = nil
        setImportingAlbum(false)
        guard let error else {
            finishPicking(job.call, failed: job.failed)
            return
        }
        job.call.keepAlive = false
        fail(job.call, error)
        bridge?.releaseCall(job.call)
    }

    /// One photo at a time, on the main queue; the files are handled on `io`.
    private func importNext(_ job: AlbumImport, _ index: Int) {
        guard albumImport === job else { return } // cancelled
        guard index < job.assets.count else {
            finishAlbum(job)
            return
        }
        let asset = job.assets.object(at: index)
        copyOriginal(of: asset) { result in
            DispatchQueue.main.async {
                guard self.albumImport === job else {
                    if case .success(let photo) = result, let file = photo["file"] as? String {
                        self.io.async { try? self.fm.removeItem(at: self.staging.appendingPathComponent(file)) }
                    }
                    return
                }
                switch result {
                case .success(var photo):
                    photo["index"] = index + 1
                    photo["total"] = job.assets.count
                    job.call.resolve(photo)
                case .failure(let error):
                    CAPLog.print("DiaryFiles: album photo failed", error)
                    if Self.describe(error).hasPrefix("quota") || self.isFull() { // the rest would fail too
                        self.finishAlbum(job, error: CocoaError(.fileWriteOutOfSpace))
                        return
                    }
                    job.failed += 1
                }
                self.importNext(job, index + 1)
            }
        }
    }

    /// The photo as the user sees it (edited, if it was), byte for byte. The
    /// video of a Live Photo is a separate resource and is never asked for.
    private func copyOriginal(of asset: PHAsset, _ done: @escaping (Result<[String: Any], Error>) -> Void) {
        let resources = PHAssetResource.assetResources(for: asset)
        let original = resources.first { $0.type == .photo }
        guard let resource = resources.first(where: { $0.type == .fullSizePhoto }) ?? original,
              let type = UTType(resource.uniformTypeIdentifier), type.conforms(to: .image) else {
            done(.failure(FileError("photo not available")))
            return
        }
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true // originals may be only in iCloud
        let temp = staging.appendingPathComponent("album-\(UUID().uuidString.lowercased())")
        PHAssetResourceManager.default().writeData(for: resource, toFile: temp, options: options) { error in
            self.io.async {
                autoreleasepool {
                    defer { try? self.fm.removeItem(at: temp) }
                    do {
                        if let error { throw error }
                        // an edited photo is called FullSizeRender, the original has the real name
                        var photo = try self.importImage(at: temp, type: type,
                                                         suggestedName: (original ?? resource).originalFilename)
                        // a position added in Photos is not in the file
                        if photo["lat"] == nil, let place = asset.location?.coordinate, CLLocationCoordinate2DIsValid(place) {
                            photo["lat"] = place.latitude
                            photo["lon"] = place.longitude
                        }
                        done(.success(photo))
                    } catch {
                        done(.failure(error))
                    }
                }
            }
        }
    }

    // MARK: - Photos from the share menu

    /// Photos waiting from the share extension. `available` is false when the
    /// app was signed without the app group and can't see them.
    @objc func sharedIds(_ call: CAPPluginCall) {
        run(call, on: io) {
            ["available": SharedInbox.folder != nil, "ids": SharedInbox.ids()]
        }
    }

    /// Imports the waiting photos like picked ones: once per photo, then
    /// `done`. They stay in the inbox until removeShared, so an app closed
    /// before saving still offers them next time.
    @objc func takeShared(_ call: CAPPluginCall) {
        call.keepAlive = true
        io.async {
            let ids = SharedInbox.ids()
            var failed = 0
            for (index, id) in ids.enumerated() {
                autoreleasepool {
                    do {
                        guard let url = SharedInbox.file(id), let type = UTType(filenameExtension: url.pathExtension) else {
                            throw FileError("photo not available")
                        }
                        var photo = try self.importImage(at: url, type: type, suggestedName: url.lastPathComponent)
                        photo["shared"] = id
                        photo["index"] = index + 1
                        photo["total"] = ids.count
                        call.resolve(photo)
                    } catch {
                        CAPLog.print("DiaryFiles: shared photo failed", error)
                        failed += 1
                        // unreadable: don't offer it for ever (a full phone is
                        // another matter, that one stays)
                        if error is FileError { SharedInbox.remove(id) }
                    }
                }
            }
            self.finishPicking(call, failed: failed)
        }
    }

    @objc func removeShared(_ call: CAPPluginCall) {
        run(call, on: io) {
            guard let id = call.getString("id") else { throw FileError("bad id") }
            SharedInbox.remove(id)
            return [:]
        }
    }

    // MARK: - Self-test (debug builds only, see ios/ci/selftest.js)

    #if DEBUG
    @objc func testImport(_ call: CAPPluginCall) {
        run(call, on: io) {
            let url = try self.stagedURL(call)
            guard let type = UTType(filenameExtension: url.pathExtension) else { throw FileError("unknown type") }
            return try self.importImage(at: url, type: type, suggestedName: "IMG_0001")
        }
    }

    /// Makes an album in the simulator's photo library from a staged file.
    @objc func testAlbum(_ call: CAPPluginCall) {
        do {
            let url = try stagedURL(call)
            let title = call.getString("title") ?? "Test"
            let copies = call.getInt("copies") ?? 1
            PHPhotoLibrary.shared().performChanges({
                let album = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: title)
                let photos = (0..<copies).compactMap { _ in
                    PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)?.placeholderForCreatedAsset
                }
                album.addAssets(photos as NSArray)
            }, completionHandler: { ok, error in
                if ok { call.resolve() } else { call.reject(error?.localizedDescription ?? "no album") }
            })
        } catch {
            fail(call, error)
        }
    }

    /// Puts a staged file in the inbox the way the share extension does.
    @objc func testShare(_ call: CAPPluginCall) {
        run(call, on: io) {
            let url = try self.stagedURL(call)
            guard let type = UTType(filenameExtension: url.pathExtension) else { throw FileError("unknown type") }
            try SharedInbox.add(url, type: type, name: "IMG_0002")
            return [:]
        }
    }

    /// Chooses a staged file as if it were picked in the Files app.
    @objc func testBackup(_ call: CAPPluginCall) {
        do {
            chosen([try stagedURL(call)], call)
        } catch {
            fail(call, error)
        }
    }

    @objc func testReport(_ call: CAPPluginCall) {
        run(call, on: io) {
            let folder = self.fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try Data((call.getString("text") ?? "").utf8).write(to: folder.appendingPathComponent("selftest.txt"), options: .atomic)
            return [:]
        }
    }
    #endif
}

extension DiaryFilesPlugin: PHPickerViewControllerDelegate, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pickCall else { return }
        pickCall = nil
        importNext(results[...], total: results.count, failed: 0, call: call)
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finishChoosing(urls)
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finishChoosing([])
    }

    /// Swiped down without choosing.
    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        if presentationController.presentedViewController is UIDocumentPickerViewController {
            finishChoosing([])
            return
        }
        guard let call = pickCall else { return }
        pickCall = nil
        finishPicking(call, failed: 0)
    }
}
