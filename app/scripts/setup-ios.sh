#!/usr/bin/env bash
# One-off iOS setup, run once in a terminal (GitHub Codespaces works, no Mac
# needed): signs in to Expo and Apple, lets Expo create the signing
# certificate and the App Store Connect app, builds, and sends the build to
# TestFlight. After this, the "Store builds" GitHub workflow does every
# later build without asking anything. See STORE.md.
#
#   bash app/scripts/setup-ios.sh api.bluerouteapp.com opsvale-ltd
#
# The second word is the Expo account or organisation that owns the project
# (optional). It must match the account whose EXPO_TOKEN the GitHub
# workflows use, or later builds and updates go to a different project.
set -euo pipefail

DOMAIN=${1:-}
OWNER=${2:-}
[ -n "$DOMAIN" ] || { echo "Usage: bash app/scripts/setup-ios.sh <server domain, e.g. api.bluerouteapp.com> [Expo owner, e.g. opsvale-ltd]"; exit 1; }

cd "$(dirname "$0")/.."
npm ci --no-audit --no-fund

# Build against the real server without changing the file in git.
cp eas.json "${TMPDIR:-/tmp}/eas.json.bak"
cp app.json "${TMPDIR:-/tmp}/app.json.bak"
trap 'cp "${TMPDIR:-/tmp}/eas.json.bak" eas.json; cp "${TMPDIR:-/tmp}/app.json.bak" app.json' EXIT
node -e '
const fs = require("fs");
const [domain, owner, build] = process.argv.slice(1);
const cfg = JSON.parse(fs.readFileSync("eas.json", "utf8"));
// eas.json has no env block of its own (the server address is not kept in git).
cfg.build.production.env = { ...cfg.build.production.env, EXPO_PUBLIC_API_URL: "https://" + domain, EXPO_PUBLIC_BUILD_ID: build };
fs.writeFileSync("eas.json", JSON.stringify(cfg, null, 2) + "\n");
if (owner) {
  const app = JSON.parse(fs.readFileSync("app.json", "utf8"));
  app.expo.owner = owner;
  fs.writeFileSync("app.json", JSON.stringify(app, null, 2) + "\n");
}
' "$DOMAIN" "$OWNER" "$(git rev-parse --short=7 HEAD 2>/dev/null || echo local) $(date -u +'%d %b %Y')"

echo
echo "== Sign in to your Expo account"
npx --yes eas-cli@latest whoami >/dev/null 2>&1 || npx --yes eas-cli@latest login
echo
echo "== Link the Expo project (and turn on over-the-air updates)"
bash scripts/link-updates.sh --interactive
echo
echo "== Build for iOS and send to TestFlight"
echo "When asked, sign in with your Apple developer account and say yes to"
echo "letting Expo create the certificate, provisioning profile and app."
npx --yes eas-cli@latest build --platform ios --profile production --auto-submit

echo
echo "Done. In App Store Connect, open the app: the number after /apps/ in the"
echo "address is its App ID. Add it to GitHub as the ASC_APP_ID variable (STORE.md)."
