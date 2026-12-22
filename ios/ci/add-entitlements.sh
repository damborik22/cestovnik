#!/bin/bash
# The archive is built unsigned, so it carries no entitlements, and the export
# only keeps the ones it finds. This signs the app locally ("ad hoc", no
# certificate) just to write them in; the export then signs it for real.
# Usage: add-entitlements.sh path/to/App.app
set -euo pipefail
app="$1"
here="$(cd "$(dirname "$0")/.." && pwd)"

find "$app/Frameworks" "$app/PlugIns/Share.appex/Frameworks" -maxdepth 1 \
  \( -name '*.framework' -o -name '*.dylib' \) -print0 2>/dev/null \
  | while IFS= read -r -d '' lib; do codesign --force --sign - "$lib"; done || true
codesign --force --sign - --entitlements "$here/App/Share/Share.entitlements" "$app/PlugIns/Share.appex"
codesign --force --sign - --entitlements "$here/App/App/App.entitlements" "$app"

for part in "$app/PlugIns/Share.appex" "$app"; do
  codesign -d --entitlements - --xml "$part" 2>/dev/null | grep 'group.com.cestovnik.app' >/dev/null \
    || { echo "::error::$part has no app group entitlement"; exit 1; }
done
codesign --verify --deep --strict "$app"
echo "Entitlements are in place"
