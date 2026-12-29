import ExpoModulesCore

/**
 Keeps what BlueRoute stores on the phone out of iCloud and computer backups:
 the database, the offline map and the search files (Documents), and the map
 library's own store (Application Support). Each item in those two folders is
 marked; marking a folder covers what's in it.

 Done when the app opens, as soon as anything is added to either folder, after
 the app saves a file (BackupExclusionModule) and when it leaves the screen,
 because iOS clears the mark on some file operations.
 */
public class BackupExclusionSubscriber: ExpoAppDelegateSubscriber {
  private static let queue = DispatchQueue(label: "blueroute.backup-exclusion", qos: .utility)
  private static var watches: [DispatchSourceFileSystemObject] = []

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let files = FileManager.default
    // Made here, so they're there to mark and to watch before anything is saved.
    for folder in Self.folders { try? files.createDirectory(at: folder, withIntermediateDirectories: true) }
    if let documents = Self.folders.first {
      try? files.createDirectory(at: documents.appendingPathComponent("SQLite", isDirectory: true), withIntermediateDirectories: true)
    }
    Self.excludeAll()
    Self.watch()
    return true
  }

  public func applicationDidEnterBackground(_ application: UIApplication) {
    Self.excludeAll()
  }

  /// Documents, then Application Support.
  private static var folders: [URL] {
    [.documentDirectory, .applicationSupportDirectory].compactMap {
      FileManager.default.urls(for: $0, in: .userDomainMask).first
    }
  }

  /// Marks again whenever an item is added to, or replaced in, either folder.
  private static func watch() {
    for folder in folders {
      let descriptor = open(folder.path, O_EVTONLY)
      guard descriptor >= 0 else { continue }
      let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: descriptor, eventMask: .write, queue: queue)
      source.setEventHandler { Self.exclude(folder) }
      source.setCancelHandler { close(descriptor) }
      source.resume()
      watches.append(source)
    }
  }

  static func excludeAll() {
    folders.forEach { Self.exclude($0) }
  }

  private static func exclude(_ folder: URL) {
    guard let items = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
    else { return }
    for var item in items {
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      do {
        try item.setResourceValues(values)
      } catch {
        NSLog("BlueRoute: couldn't keep %@ out of backups: %@", item.lastPathComponent, error.localizedDescription)
      }
    }
  }
}
