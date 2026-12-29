// Checks that everything BlueRoute keeps in Documents and Application Support
// stays out of backups: each item is marked itself, or is in a marked folder.
// Run by check-ios-storage.sh on the simulated iPhone's copy of the app's
// files. Also lists what's in the app's preferences, which iOS always backs
// up: nothing about a crew belongs there.
//   check <the app's data folder>
//   clear <file>    takes a file's mark off, as a save can
import Foundation

func marked(_ item: URL) -> Bool {
  var fresh = URL(fileURLWithPath: item.path)
  fresh.removeAllCachedResourceValues()
  return (try? fresh.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup ?? false
}

let command = CommandLine.arguments[1]
let target = URL(fileURLWithPath: CommandLine.arguments[2])

func attributes(_ path: String) -> [String] {
  let size = listxattr(path, nil, 0, 0)
  guard size > 0 else { return [] }
  var names = [CChar](repeating: 0, count: size)
  listxattr(path, &names, size, 0)
  return names.split(separator: 0).map { String(decoding: $0.map(UInt8.init(bitPattern:)), as: UTF8.self) }
}

if command == "clear" {
  var file = target
  var values = URLResourceValues()
  values.isExcludedFromBackup = false
  try? file.setResourceValues(values)
  // The simulated iPhone can keep the mark under another name than the Mac's.
  let removed = attributes(target.path).filter { $0.lowercased().contains("backup") }
  for name in removed { removexattr(target.path, name, 0) }
  print(marked(target) ? "still marked" : "cleared", removed, "left:", attributes(target.path))
  exit(marked(target) ? 1 : 0)
}

var bad = false
func check(_ folder: URL, _ name: String, covered: Bool) {
  let items = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
  for item in items.sorted(by: { $0.path < $1.path }) {
    let own = marked(item)
    let path = "\(name)/\(item.lastPathComponent)"
    if own || covered {
      print("kept out of backups\(own ? "" : " (by its folder)"): \(path)")
    } else {
      print("::error::would be in backups: \(path)")
      bad = true
    }
    var isFolder: ObjCBool = false
    if FileManager.default.fileExists(atPath: item.path, isDirectory: &isFolder), isFolder.boolValue {
      check(item, path, covered: own || covered)
    }
  }
}
for name in ["Documents", "Library/Application Support"] {
  check(target.appendingPathComponent(name), name, covered: false)
}

let prefs = target.appendingPathComponent("Library/Preferences")
for file in (try? FileManager.default.contentsOfDirectory(at: prefs, includingPropertiesForKeys: nil)) ?? [] {
  let keys = (NSDictionary(contentsOf: file)?.allKeys as? [String]) ?? []
  print("preferences: \(file.lastPathComponent): \(keys.sorted().joined(separator: ", "))")
}
exit(bad ? 1 : 0)
