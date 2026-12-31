#!/usr/bin/env bash
# Shows an Apple push key (.p8) as short groups to type into the server's own
# screen, where long pasted text can arrive garbled. Run it on the Mac that has
# the file; it only reads it, and sends nothing anywhere. What it shows IS the
# key: don't photograph or share it.
#   bash tools/apple-key-groups.sh ~/Downloads/AuthKey_XXXXXXXXXX.p8
# The other half is server/scripts/set-keys.sh, which checks every group.
set -euo pipefail

file=${1:?Usage: apple-key-groups.sh AuthKey_XXXXXXXXXX.p8}
digest() { printf %s "$1" | shasum -a 256 | cut -c1-"$2"; }

# Apple's file is a P-256 key: 32 secret bytes, marked by 02 01 01 04 20.
der=$(grep -v -- '-----' "$file" | openssl base64 -d | od -An -v -tx1 | tr -d ' \n')
secret=$(sed -nE 's/^.*0201010420([0-9a-f]{64}).*$/\1/p' <<<"$der")
if [ "${#secret}" != 64 ] || [[ $der != *2a8648ce3d030107* ]]; then
  echo "That isn't an Apple push key file (AuthKey_....p8)."
  exit 1
fi

name=$(basename "$file")
if [[ $name =~ ^AuthKey_([A-Z0-9]{10}) ]]; then
  echo "Key ID:  ${BASH_REMATCH[1]}"
else
  echo "Key ID:  not in the file's name; it's on the Keys page of your Apple developer account"
fi
echo
for i in 1 2 3 4 5 6 7 8; do
  group=${secret:$(((i - 1) * 8)):8}
  echo "Group $i:  $group $(digest "$i:$group" 2)"
done
echo "Last:     $(digest "$secret" 4)"
echo
echo "Only the digits 0-9 and letters a-f. Type clear when you've finished."
