#!/usr/bin/env bash
# Checks a built APK on a running Android emulator: it opens and stays open,
# its files can't be backed up, and a team joined before team codes moved to
# secure storage is still there after the update, with the code out of the
# database. Run by the Android app workflow on test builds.
# Needs an emulator image that allows "adb root" (google_apis, not google_play).
#   bash scripts/check-android.sh <app.apk> <folder for screenshots>
set -euo pipefail
apk=$1 shots=$2
app=com.blueroute.patrol
db=/data/data/$app/files/SQLite/blueroute.db
mkdir -p "$shots"

fail() {
  echo "::error::$1"
  adb logcat -d -t 400 | grep -E "AndroidRuntime|ReactNativeJS|$app" | tail -60 || true
  exit 1
}
setting() { adb shell "sqlite3 $db \"SELECT value FROM settings WHERE key='$1'\"" | tr -d '\r'; }
open_app() {
  adb logcat -c || true
  adb shell am start -W -n "$app/.MainActivity" >/dev/null
  sleep "${1:-25}"
  adb shell pidof "$app" >/dev/null || fail "BlueRoute isn't running after it was opened (crashed on start?)"
  # Read whole first: "grep -q" ends early, which would look like nothing found.
  local log; log=$(adb logcat -d -s AndroidRuntime:E)
  if grep -q "Process: $app" <<<"$log"; then fail "BlueRoute crashed"; fi
}

# Just after start-up the emulator can drop this connection ("unable to connect
# for root: closed"), so it's asked again until the shell really is root.
for _ in 1 2 3 4 5 6; do
  adb root >/dev/null 2>&1 || true
  sleep 3; adb wait-for-device
  [ "$(adb shell id -u 2>/dev/null | tr -d '\r')" = 0 ] && { root=1; break; }
done
[ "${root:-}" = 1 ] || fail "Couldn't get root on the emulator"
# No network: a check mustn't reach the live server, or count as an install.
adb shell cmd connectivity airplane-mode enable
for _ in 1 2 3 4 5; do adb shell ping -c1 -W2 1.1.1.1 >/dev/null 2>&1 || { offline=1; break; }; sleep 2; done
[ "${offline:-}" = 1 ] || fail "Couldn't turn the emulator's network off"
adb install -r "$apk" >/dev/null
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do adb shell pm grant "$app" "android.permission.$p"; done

echo "== Opens"
open_app 40
adb exec-out screencap -p > "$shots/1-first-screen.png"
adb shell "[ -f $db ]" || fail "No database at $db: update this check"
echo "Running, database made."

echo "== Backups"
flags=$(adb shell dumpsys package "$app" | grep -E "^ *(pkgFlags|flags)=") || fail "Couldn't read the app's flags: update this check"
if grep -q ALLOW_BACKUP <<<"$flags"; then fail "The installed app allows backups"; fi
adb shell bmgr enable true >/dev/null
adb shell bmgr transport com.android.localtransport/.LocalTransport >/dev/null
out=$(adb shell bmgr backupnow "$app" | tr -d '\r'); echo "$out"
grep -q "Package $app with result: Backup is not allowed" <<<"$out" || fail "Android didn't refuse to back BlueRoute up"

echo "== A team joined before secure storage"
# Made up: no team has it.
code=TESTTESTTESTTESTTESTTEST
adb shell am force-stop "$app"
owner=$(adb shell stat -c %u:%g "$db" | tr -d '\r')
adb shell "sqlite3 $db \"INSERT OR REPLACE INTO settings VALUES ('teamCode','$code'),('teamMember','00000000000000000000000000000000'),('teamToken','test-token'),('signedOff','1'); PRAGMA wal_checkpoint(TRUNCATE);\"" >/dev/null
adb shell "chown $owner $db*; restorecon $db*"
[ "$(setting teamCode)" = "$code" ] || fail "The check couldn't set up the old team"
adb shell "chown $owner $db*; restorecon $db*"
for launch in 1 2; do
  open_app
  adb shell am force-stop "$app"
  [ -z "$(setting teamCode)$(setting teamToken)" ] || fail "Launch $launch: the team code or token is still in the database"
  [ "$(setting teamCodeSecure)$(setting teamTokenSecure)" = 11 ] || fail "Launch $launch: the team was lost instead of moved"
  adb shell "chown $owner $db*; restorecon $db*"
done
if adb shell "grep -rl $code /data/data/$app/shared_prefs" | grep -q .; then fail "The team code is stored readable"; fi
echo "Moved, and still there on the next launch."
open_app
adb exec-out screencap -p > "$shots/2-in-a-team.png"
echo "All checks passed."
