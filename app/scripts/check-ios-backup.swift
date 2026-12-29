// Checks that everything BlueRoute keeps in Documents is marked to stay out of
// backups. Run by the iOS check on the simulated iPhone's copy of the app's
// files. Also lists what's in Application Support, for information.
//   swift scripts/check-ios-backup.swift <the app's data folder>
import Foundation

let data = URL(fileURLWithPath: CommandLine.arguments[1])

func items(_ path: String) -> [(name: String, excluded: Bool)] {
  let dir = data.appendingPathComponent(path)
  let found = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
  return found.map { url in
    let values = try? url.resourceValues(forKeys: [.isExcludedFromBackupKey])
    return ("\(path)/\(url.lastPathComponent)", values?.isExcludedFromBackup ?? false)
  }
}

for item in items("Library/Application Support") {
  print("\(item.excluded ? "kept out of backups" : "in backups"): \(item.name)")
}
let documents = items("Documents")
for item in documents { print("\(item.excluded ? "kept out of backups" : "in backups"): \(item.name)") }
let missed = documents.filter { !$0.excluded }
for item in missed { print("::error::\(item.name) would be in the phone's backups") }
exit(documents.isEmpty || !missed.isEmpty ? 1 : 0)
