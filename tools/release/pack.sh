#!/usr/bin/env bash
# Build both editions into dist/ (each a .kiln and a release zip holding it). Prerequisites: bun, .NET and native/kwtls/dist.
# SOURCE_DATE_EPOCH defaults to the source commit's time (or the fixed epoch for an exported source tree).
# Extra arguments are passed to dotnet (for example -p:WebAdminBrokerPins=<public-pins.json>).
set -euo pipefail
here=$(cd "$(dirname "$0")/../.." && pwd)
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(git -C "$here" log -1 --format=%ct 2>/dev/null || echo 1767225600)}
version=$(sed -n 's/.*<WebAdminVersion>\(.*\)<\/WebAdminVersion>.*/\1/p' "$here/Directory.Build.props")
mkdir -p "$here/dist"
(cd "$here/web" && bun install --frozen-lockfile)
for edition in github nexus; do
  (cd "$here/web" && VITE_KW_EDITION=$edition bun run build)
  (cd "$here" && dotnet build src/Kilnwarden -c Release -t:KilnPack -p:UseSharedCompilation=false -p:KilnwardenEdition="$edition" "$@")
  suffix=""
  if [ "$edition" = nexus ]; then suffix=-nexus; fi
  for name in "kilnwarden-$version$suffix.kiln" "kilnwarden-$version$suffix.zip"; do
    cp "$here/bin/Release/$edition/$name" "$here/dist/$name"
    echo "$name ($(stat -c %s "$here/dist/$name") bytes)"
    sha256sum "$here/dist/$name"
  done
done
