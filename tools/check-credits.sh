#!/usr/bin/env bash
# Keeps AI tools' names out of the public code history (Josh's rule, 29 Dec 2026).
#   tools/check-credits.sh <range> [git log options]
# Looks at who made each commit and at its whole message. TITLE, if set, is
# checked too. Any git error counts as a failure.
set -euo pipefail
names='claude|anthropic'

log=$(git log "${@:2}" --format='%h  %an <%ae>%n%h  %cn <%ce>%n%w(0,2,2)%B' "$1" --)
if found=$(printf '%s\n%s\n' "title: ${TITLE:-}" "$log" | grep -iE "$names" | sort -u); then
  printf 'Not allowed in the code history:\n%s\n' "$found"
  cat <<'HELP'

To fix it on your own branch, make it one clean commit:
  git config user.name 1jo39donovan-sketch
  git config user.email 235329092+1jo39donovan-sketch@users.noreply.github.com
  git fetch origin main && git merge origin/main
  git reset --soft origin/main && git commit     (no credit or session lines)
  git push --force-with-lease
HELP
  exit 1
fi
echo "Clean: $1"
