#!/usr/bin/env bash
# Checks what the installed app keeps on a booted simulated iPhone: every file
# stays out of the phone's backups, also after the app saves one again, and a
# team from an older version moves to the Keychain. Run by the iOS check, on a
# build whose server address is http://127.0.0.1:8790 (check-ios-server.py).
#   bash scripts/check-ios-storage.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
app=com.blueroute.patrol
work=$(mktemp -d)
data=$(xcrun simctl get_app_container booted $app data)
documents="$data/Documents"
db="$documents/SQLite/blueroute.db"

fail() { echo "::error::$1"; cat "$work/server.log" 2>/dev/null || true; exit 1; }
# Notes a failure and carries on, so one run shows everything that's wrong.
bad=0
wrong() { echo "::error::$1"; bad=1; }
sql() { sqlite3 -cmd ".timeout 5000" "$db" "$1"; }
setting() { sql "SELECT value FROM settings WHERE key='$1'"; }
close_app() { xcrun simctl terminate booted $app || true; }
# Waits up to 60 s for a line in the stand-in server's log.
served() {
  for _ in $(seq 1 30); do grep -q "$1" "$work/server.log" && { sleep 5; return 0; }; sleep 2; done
  fail "The app didn't ask for the places file ($1)"
}

[ -f "$db" ] || fail "No database where it's expected: update this check."
swiftc -o "$work/backup" "$here/check-ios-backup.swift"
close_app
python3 "$here/check-ios-server.py" 8790 "$work/backup" "$documents/places.txt" > "$work/server.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true' EXIT
sleep 1

echo "== Files the app saves"
sql "DELETE FROM settings WHERE key='placesCheckedAt'"
xcrun simctl launch booted $app
served "served copy 1"
grep -q "2026-12-01" "$documents/places.txt" || wrong "The places file wasn't saved"
"$work/backup" check "$data" || wrong "A new file would be in backups"

echo "== The same file saved again, its mark gone"
close_app
sql "DELETE FROM settings WHERE key='placesCheckedAt'"
xcrun simctl launch booted $app
served "served copy 2"
grep -q "mark cleared" "$work/server.log" || wrong "The check couldn't take the mark off first"
grep -q "2026-12-02" "$documents/places.txt" || wrong "The places file wasn't saved again"
"$work/backup" check "$data" || wrong "A file saved again would be in backups"

echo "== Files that appear while the app is open"
support="$data/Library/Application Support"
echo one > "$documents/check.txt"
mkdir -p "$documents/check-folder/inside" "$support"
echo one > "$support/check.txt"
sleep 3
echo two > "$documents/check-folder/inside/check.txt"
echo two > "$work/new"; mv "$work/new" "$documents/check.txt"
sleep 3
"$work/backup" check "$data" || wrong "A file that appeared would be in backups"
rm -rf "$documents/check.txt" "$documents/check-folder" "$support/check.txt"

# As on Android (check-android.sh): a team saved in the database by an older
# version moves to the Keychain, and is still there next time. Made-up code.
echo "== A team joined before secure storage"
close_app
sql "INSERT OR REPLACE INTO settings VALUES ('teamCode','TESTTESTTESTTESTTESTTEST'),('teamMember','00000000000000000000000000000000'),('teamToken','test-token'),('signedOff','1');"
for launch in 1 2; do
  xcrun simctl launch booted $app
  sleep 25
  close_app
  [ -z "$(setting teamCode)$(setting teamToken)" ] || wrong "Launch $launch: the team code or token is still in the database"
  [ "$(setting teamCodeSecure)$(setting teamTokenSecure)" = 11 ] || wrong "Launch $launch: the team was lost instead of moved"
done
cat "$work/server.log"
[ "$bad" = 0 ] || exit 1
echo "Moved, and still there on the next launch."
echo "All checks passed."
