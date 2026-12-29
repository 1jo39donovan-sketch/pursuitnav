import ExpoModulesCore

/**
 Keeps what BlueRoute stores on the phone (the database, the offline map, the
 search files) out of iCloud and computer backups. Everything the app keeps is
 in Documents, so each item there is marked; marking a folder covers what's in it.

 Done when the app opens and again when it leaves the screen, because iOS
 clears the mark on some file operations, and backups run while the phone is locked.
 */
public class BackupExclusionSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // The database's folder, made here so it's marked before anything is saved in it.
    if let documents = Self.documents {
      try? FileManager.default.createDirectory(
        at: documents.appendingPathComponent("SQLite", isDirectory: true), withIntermediateDirectories: true)
    }
    Self.excludeAll()
    return true
  }

  public func applicationDidEnterBackground(_ application: UIApplication) {
    Self.excludeAll()
  }

  private static var documents: URL? {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
  }

  private static func excludeAll() {
    guard let documents,
      let items = try? FileManager.default.contentsOfDirectory(at: documents, includingPropertiesForKeys: nil)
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
