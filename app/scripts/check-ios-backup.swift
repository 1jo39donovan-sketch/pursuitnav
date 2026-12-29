// Checks that everything BlueRoute keeps in Documents and Application Support
// is marked to stay out of backups, while the app is open. Run by the iOS check
// on the simulated iPhone's copy of the app's files. Also lists what's in the
// app's preferences, which iOS always backs up: nothing about a crew belongs there.
//   swift scripts/check-ios-backup.swift <the app's data folder>
import Foundation

let data = URL(fileURLWithPath: CommandLine.arguments[1])
var bad = false

for folder in ["Documents", "Library/Application Support"] {
  let dir = data.appendingPathComponent(folder)
  let items = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
  if folder == "Documents" && items.isEmpty {
    print("::error::Nothing in Documents: update this check")
    bad = true
  }
  for item in items {
    let out = (try? item.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup ?? false
    print("\(out ? "kept out of backups" : "::error::would be in backups"): \(folder)/\(item.lastPathComponent)")
    if !out { bad = true }
  }
}

let prefs = data.appendingPathComponent("Library/Preferences")
for file in (try? FileManager.default.contentsOfDirectory(at: prefs, includingPropertiesForKeys: nil)) ?? [] {
  let keys = (NSDictionary(contentsOf: file)?.allKeys as? [String]) ?? []
  print("preferences: \(file.lastPathComponent): \(keys.sorted().joined(separator: ", "))")
}
exit(bad ? 1 : 0)
