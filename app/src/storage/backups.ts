// Keeps the app's files out of the phone's backups. iOS can clear a file's
// mark when the file is saved, so whatever saves one calls this straight
// after. Nothing to do on Android (the app's manifest covers every file) or
// in a browser.
import { requireOptionalNativeModule } from "expo";

const native = requireOptionalNativeModule<{ excludeAll(): void }>("BackupExclusion");

export function keepFilesOutOfBackups(): void {
  try {
    native?.excludeAll();
  } catch {
    // Marked again when the app next leaves the screen or opens.
  }
}
