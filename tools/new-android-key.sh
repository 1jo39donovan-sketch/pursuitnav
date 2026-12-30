#!/usr/bin/env bash
# Makes the key that signs BlueRoute's Android app (DEPLOY.md, section 4), as
# two files to paste into GitHub's secrets and keep in a password manager.
# Uses only openssl, which every Mac has. Shows the key's fingerprint, which
# isn't secret, and never the key or its password.
#   bash tools/new-android-key.sh [folder]
set -euo pipefail
umask 077

dir=${1:-"$HOME/BlueRoute Android key $(date +%Y-%m-%d)"}
[ -e "$dir" ] && { echo "There's already something at $dir. Move it, or give another folder." >&2; exit 1; }
mkdir -p "$dir"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

SIGNING_KEY_PASSWORD=$(openssl rand -hex 32)
export SIGNING_KEY_PASSWORD
openssl req -x509 -newkey rsa:4096 -sha256 -nodes -days 10950 -subj "/O=OPSVALE LTD/CN=BlueRoute" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
openssl pkcs12 -export -name blueroute -inkey "$work/key.pem" -in "$work/cert.pem" \
  -passout env:SIGNING_KEY_PASSWORD -out "$work/key.p12"

openssl base64 -A -in "$work/key.p12" > "$dir/ANDROID_SIGNING_KEY.txt"
printf '%s' "$SIGNING_KEY_PASSWORD" > "$dir/ANDROID_SIGNING_KEY_PASSWORD.txt"
openssl x509 -in "$work/cert.pem" -noout -fingerprint -sha256 | sed 's/.*=//; s/://g' | tr 'A-F' 'a-f' > "$dir/fingerprint.txt"

echo "Made in: $dir"
echo "Fingerprint (SHA-256): $(cat "$dir/fingerprint.txt")"
echo "Next: DEPLOY.md, section 4, from step 2. Don't send these files to anyone or commit them."
