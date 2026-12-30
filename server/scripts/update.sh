#!/usr/bin/env bash
# Keeps the server on the latest tested code. Cron runs it every 5 minutes
# (scripts/cron.sh). With nothing new on main it stops in a second. With a
# new commit it takes it, rebuilds the API, restarts, and checks the server
# still works (scripts/check-server.sh: health, a London route, address
# search). If it doesn't, it goes back to the code it was running, and won't
# try that commit again: the next commit on main gets its own try.
#
# It takes a commit only once GitHub says the "CI" workflow (ci.yml) passed on
# that very commit, usually a minute or two after a merge; the checks here
# catch what tests can't (the real data, the box). To take a commit without
# waiting (GitHub Actions down, an urgent fix), on the server:
#   SKIP_CI_CHECK=1 bash server/scripts/update.sh
# Everything in main(), run on the last line, so a git pull that changes this
# file can't change it under a running bash.
main() {
set -uo pipefail

cd "$(dirname "$0")/../.."
REPO=$PWD
say() { echo "$(date -Is) $*"; }
FAILED=$REPO/server/data/update-failed
# While an update is under way: the version it started from.
STARTED=$REPO/server/data/update-started

# One at a time; and not while the weekly map build is swapping tiles in
# (routing is briefly down then, and the checks would wrongly fail).
exec 9>"${UPDATE_LOCK:-/var/lock/blue-route-update.lock}"
flock -n 9 || exit 0
[ -d server/data/valhalla-next ] && exit 0
# The schedule this code wants (quick; a server set up before a schedule
# change takes it on its next run).
bash server/scripts/cron.sh || say "couldn't update the schedule"

# The last run was cut off partway (a reboot, a crash), so the code here and what's
# running may differ: back to the version that worked first, then on as usual.
if [ -s "$STARTED" ]; then
  back=$(cat "$STARTED")
  say "the last update was cut off: going back to ${back:0:7} first"
  if ! git cat-file -e "$back^{commit}" 2>/dev/null; then
    say "${back:0:7} isn't a version this server has: staying on the code here"
    back=$(git rev-parse HEAD)
  fi
  # If that fails, a newer version still gets its try below; with none, this
  # runs again in 5 minutes.
  if RECREATE_CADDY=1 apply "$back"; then
    rm -f "$STARTED"
  else
    say "couldn't go back to ${back:0:7}"
    cd "$REPO" || exit 1
  fi
fi

BRANCH=${BRANCH:-main}
if ! git fetch -q origin "$BRANCH" 2>/dev/null; then
  # A server set to follow a pull request's branch carries on from main once
  # that branch is merged and deleted.
  BRANCH=main
  git fetch -q origin main || { say "can't reach GitHub; trying again in 5 minutes"; exit 0; }
fi
old=$(git rev-parse HEAD)
new=$(git rev-parse "origin/$BRANCH")
[ "$old" = "$new" ] && exit 0
[ "$(cat "$FAILED" 2>/dev/null)" = "$new" ] && exit 0
if [ "${SKIP_CI_CHECK:-}" != 1 ]; then
  ci=$(ci_result "$new")
  [ "$ci" = success ] || { say "not taking ${new:0:7} yet: CI on it says ${ci:-nothing (no answer from GitHub)}"; exit 0; }
fi

domain=$(grep -E '^DOMAIN=' server/.env | cut -d= -f2-)
say "updating ${old:0:7} -> ${new:0:7}"
echo "$old" >"$STARTED"
sync "$STARTED"  # on the disk before the code changes, in case the power goes
if apply "$new" && bash "$REPO/server/scripts/check-server.sh" "https://$domain" --local --wait 180; then
  rm -f "$FAILED" "$STARTED"
  say "live on ${new:0:7}"
  after_update
  exit 0
fi

say "checks failed on ${new:0:7}: going back to ${old:0:7}"
echo "$new" >"$FAILED"
if apply "$old" && bash "$REPO/server/scripts/check-server.sh" "https://$domain" --local --wait 180; then
  say "back on ${old:0:7}, working"
else
  say "still failing on ${old:0:7} after going back: needs a look"
fi
rm -f "$STARTED"
exit 1
}

# What CI said about a commit: success, failure and so on; the run's state while
# it isn't finished; "not started"; or nothing if GitHub can't be asked. Only a
# finished run for a push to the branch being followed counts: a pull request's
# run tests a different, merged commit.
ci_result() {
  local slug
  slug=$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')
  # GH_CURL_AUTH: the server's key, once the repository is private.
  curl -fsSL -m 20 ${GH_CURL_AUTH[@]+"${GH_CURL_AUTH[@]}"} "${CI_RUNS_API:-https://api.github.com/repos/$slug/actions/workflows/ci.yml/runs}?event=push&branch=$BRANCH&head_sha=$1&per_page=1" 2>/dev/null |
    python3 -c '
import json, sys
try:
    runs = json.load(sys.stdin)["workflow_runs"]
except (ValueError, KeyError):
    sys.exit()
runs = [r for r in runs if (r["head_sha"], r["event"], r["head_branch"]) == (sys.argv[1], "push", sys.argv[2])]
run = runs[0] if runs else {"status": "not started"}
print(run["conclusion"] if run["status"] == "completed" else run["status"])' "$1" "$BRANCH"
}

# Puts the server on that commit: the code, then the API rebuilt and restarted.
apply() {
  local before
  before=$(git -C "$REPO" rev-parse HEAD)
  git -C "$REPO" reset -q --hard "$1" || return 1
  cd "$REPO/server" || return 1
  # The API reports the version it runs (GET /health).
  sed -i '/^VERSION=/d' .env && echo "VERSION=${1:0:7}" >>.env
  # The API runs as the node user (uid 1000) and writes learning totals here.
  mkdir -p data/learned && chown 1000:1000 data/learned 2>/dev/null
  docker compose up -d --build --remove-orphans </dev/null || return 1
  # Caddy reads its settings only when it starts, and its container keeps the
  # old file until it's made again: compose doesn't see a change inside it.
  if [ "${RECREATE_CADDY:-}" = 1 ] || ! git -C "$REPO" diff --quiet "$before" "$1" -- server/Caddyfile; then
    docker compose up -d --force-recreate --no-deps caddy </dev/null || return 1
  fi
  cd "$REPO"
}

# Once a new version is live: the schedule it wants, and data it needs now.
after_update() {
  cd "$REPO/server"
  docker image prune -f >/dev/null 2>&1 || true
  bash scripts/cron.sh || say "couldn't update the schedule"
  # A new kind of search data (e.g. the named-roads list) is built now rather
  # than waiting for the weekly map refresh.
  if [ ! -s data/places/roads.txt.gz ] || [ ! -s data/places/entrances.txt.gz ]; then
    bash scripts/build-places.sh </dev/null || say "search data rebuild failed; the weekly refresh will retry"
  fi
  # A server from before house-number search gets it now rather than at the
  # next daily refresh: downloaded from GitHub, or else built here in the
  # background (it takes about an hour).
  if ! grep -q '^NOMINATIM_DATA=' .env 2>/dev/null; then
    code=0
    bash scripts/fetch-data.sh </dev/null || code=$?
    if [ "$code" = 2 ]; then
      bash scripts/build-geocoder.sh --background </dev/null || say "couldn't start the geocoder build"
    fi
  fi
  # Live closures need Valhalla's avoid-area limits raised (new map builds do it).
  if [ "$(bash scripts/valhalla-limits.sh data/valhalla || true)" = "changed" ]; then
    docker compose restart valhalla </dev/null
  fi
}

main "$@"
