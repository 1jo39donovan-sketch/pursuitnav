import ExpoModulesCore

/// Lets the app mark its files again right after it saves one
/// (src/storage/backups.ts): a save can clear the mark.
public class BackupExclusionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BackupExclusion")

    Function("excludeAll") {
      BackupExclusionSubscriber.excludeAll()
    }
  }
}
