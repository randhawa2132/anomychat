#!/usr/bin/env bash
# Offers an Android build to everyone whose app uses this server.
set -euo pipefail

apk="${1:-}"; version="${2:-}"; code="${3:-}"
if [[ ! -f "$apk" || ! "$version" =~ ^[0-9]+(\.[0-9]+)+$ || ! "$code" =~ ^[1-9][0-9]*$ ]]; then
  echo "Usage: bash infra/server/publish-app.sh <file.apk> <version> <versionCode>" >&2
  echo "Both numbers are in android/app/build.gradle, for example 0.1.10 and 11." >&2
  exit 1
fi
folder="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/web/app"
mkdir -p "$folder"
# The app file goes first, so phones never hear about a version they cannot download yet.
cp -- "$apk" "$folder/.new.apk"
chmod 644 "$folder/.new.apk"
mv -- "$folder/.new.apk" "$folder/anomychat.apk"
printf '{"version":"%s","versionCode":%s}\n' "$version" "$code" > "$folder/.new.json"
chmod 644 "$folder/.new.json"
mv -- "$folder/.new.json" "$folder/android.json"
chmod 755 "$folder"
echo "Version $version is now offered to Android users of this server."
