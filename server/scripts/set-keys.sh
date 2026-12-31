#!/usr/bin/env bash
# Sets the usage page's password (STATS_TOKEN) and the Apple key for iPhone
# alerts (APNS_*) in .env, by typing, on the server's own screen:
#   bash scripts/set-keys.sh         asks for each; Enter leaves one as it is
#   bash scripts/set-keys.sh undo    puts back what was there before
# It restarts the API, checks it (and the Apple key, with Apple), and puts the
# old settings back by itself if anything fails. It prints no saved key.
# The Apple key is typed in groups, from tools/apple-key-groups.sh on the Mac.
main() {
set -uo pipefail
umask 077
cd "$(dirname "$0")/.." || exit 1
. scripts/lib.sh
BACKUP=.env.before-keys

[ -f .env ] || { echo "There's no .env here: is this the server?"; exit 1; }
domain=$(setting DOMAIN)

# Not while an update is under way: it writes .env and restarts the API too.
exec 9>"${UPDATE_LOCK:-/var/lock/blue-route-update.lock}"
flock -w "${LOCK_WAIT:-600}" 9 || { echo "The server is updating itself. Try again in a few minutes. Nothing was changed."; exit 1; }

if [ "${1:-}" = undo ]; then
  [ -f "$BACKUP" ] || { echo "Nothing to undo."; exit 1; }
  if put_back; then echo "Done: the settings from before are back."; else echo "The old settings are back, but the check failed: ask for help."; exit 1; fi
  exit 0
fi

echo "Usage page password: $(is_set STATS_TOKEN)"
echo "Apple key:           $(is_set APNS_KEY)"
echo "Apple Key ID:        $(is_set APNS_KEY_ID)"
echo "Apple Team ID:       $(is_set APNS_TEAM_ID)"
echo
echo "Press Enter on its own to leave something as it is."
echo

ask_password
ask_apple_key
if [ -n "$apple" ]; then
  key_id='' team_id=''
  ask_id "Key ID" key_id
  ask_id "Team ID" team_id
fi
if [ -z "$password$apple" ]; then echo "Nothing changed."; exit 0; fi

cp -p .env "$BACKUP" || { echo "Couldn't make a backup, so nothing was changed."; exit 1; }
[ -n "$password" ] && set_setting STATS_TOKEN "$password"
if [ -n "$apple" ]; then
  set_setting APNS_KEY "$apple"
  set_setting APNS_KEY_ID "$key_id"
  set_setting APNS_TEAM_ID "$team_id"
fi

echo "Restarting BlueRoute and checking it (up to a few minutes)..."
if restart && password_works && apple_works; then
  echo
  echo "ALL DONE. Everything works."
  exit 0
fi
echo
echo "That didn't work, so the old settings are going back."
if put_back; then echo "BlueRoute is working as before. Nothing was changed."; else echo "BlueRoute needs a look: ask for help."; fi
exit 1
}

is_set() { if [ -n "$(setting "$1")" ]; then echo "set"; else echo "MISSING"; fi; }
digest() { printf %s "$1" | sha256sum | cut -c1-"$2"; }
# Stops if there's nobody to answer, rather than asking for ever.
ask() { read -rp "$1" "$2" || { echo; echo "Stopped. Nothing was changed."; exit 1; }; }

ask_password() {
  while :; do
    ask "Usage page password: " password
    [ -z "$password" ] && return
    if [[ ! $password =~ ^[A-Za-z0-9-]{16,100}$ ]]; then
      echo "  Use at least 16 letters, numbers and hyphens, nothing else."
      continue
    fi
    ask "The same again: " again
    [ "$password" = "$again" ] && return
    echo "  Those two don't match."
  done
}

# 8 groups of 8, each with 2 check digits, then 4 for the whole key.
ask_apple_key() {
  local i typed secret last
  apple=''
  while :; do
    secret=''
    for i in 1 2 3 4 5 6 7 8; do
      while :; do
        ask "Apple key, group $i of 8: " typed
        typed=$(tr -d ' -' <<<"${typed,,}")
        [ -z "$typed" ] && [ "$i" = 1 ] && return
        [[ $typed =~ ^[0-9a-f]{10}$ ]] && [ "$(digest "$i:${typed:0:8}" 2)" = "${typed:8}" ] && break
        echo "  That group has a typing mistake. Try it again."
      done
      secret+=${typed:0:8}
    done
    ask "Apple key, last 4: " last
    if [ "$(digest "$secret" 4)" = "$(tr -d ' ' <<<"${last,,}")" ]; then break; fi
    echo "  That doesn't match. Start again from group 1."
  done
  # The API reads the key as a PEM file in base64 on one line.
  apple=$(python3 -c '
import base64, sys
der = bytes.fromhex("30310201010420" + sys.stdin.read().strip() + "a00a06082a8648ce3d030107")
body = base64.b64encode(der).decode()
pem = "-----BEGIN EC PRIVATE KEY-----\n" + body[:64] + "\n" + body[64:] + "\n-----END EC PRIVATE KEY-----\n"
print(base64.b64encode(pem.encode()).decode())' <<<"$secret") || { echo "Couldn't read the key. Nothing was changed."; exit 1; }
}

ask_id() {
  local typed
  while :; do
    ask "Apple $1 (10 letters and numbers): " typed
    typed=${typed^^}
    [[ $typed =~ ^[A-Z0-9]{10}$ ]] && break
    echo "  It should be exactly 10 letters and numbers."
  done
  printf -v "$2" %s "$typed"
}

restart() {
  docker compose up -d </dev/null && bash scripts/check-server.sh "https://$domain" --local --wait 180
}

password_works() {
  [ -z "$password" ] && return 0
  local code
  code=$(printf 'Authorization: Bearer %s\n' "$password" |
    curl -sS -m 20 -o /dev/null -w '%{http_code}' --resolve "$domain:443:127.0.0.1" -H @- "https://$domain/stats")
  if [ "$code" = 200 ]; then echo "PASS  usage page password"; else echo "FAIL  usage page password (HTTP $code)"; return 1; fi
}

# Asks Apple to alert a phone that doesn't exist. Apple checks the key first:
# "no such phone" means it took the key; anything else means it didn't.
apple_works() {
  [ -z "$apple" ] && return 0
  local answer
  answer=$(docker compose exec -T api node --input-type=module -e '
import { ApnsSender } from "/app/dist/push.js";
const e = process.env;
setTimeout(() => (console.log("no answer from Apple"), process.exit(0)), 45000); // also keeps this running until Apple answers
let why = "no answer from Apple";
const s = new ApnsSender({ key: e.APNS_KEY, keyId: e.APNS_KEY_ID, teamId: e.APNS_TEAM_ID, topic: e.APNS_TOPIC || "com.blueroute.patrol" }, (r) => (why = r));
const gone = await s.alert(["0".repeat(64)], Date.now() + 60000);
console.log(gone.length === 1 ? "accepted" : why);
process.exit(0);' </dev/null 2>&1 | tail -n 1)
  if [ "$answer" = accepted ]; then echo "PASS  Apple accepts the key"; else echo "FAIL  Apple key: $answer"; return 1; fi
}

# Only these four: the rest of .env may have moved on since (the version, the map).
put_back() {
  local name old
  for name in STATS_TOKEN APNS_KEY APNS_KEY_ID APNS_TEAM_ID; do
    old=$(grep -E "^$name=" "$BACKUP" | tail -n 1 | cut -d= -f2-)
    if [ "$(setting "$name")" != "$old" ]; then set_setting "$name" "$old"; fi
  done
  restart
}

main "$@"
