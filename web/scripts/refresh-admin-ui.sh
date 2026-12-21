#!/usr/bin/env bash
# refresh-admin-ui.sh <kiln worktree>: builds @kiln/admin-ui in a kiln worktree (launcher/packages/admin-ui, `bun run
# build:admin-ui` in launcher/) and vendors the BUILT package into web/vendor/admin-ui/: package.json, the bundle, the
# stylesheet and the declarations (no source map: it would carry the launcher's sources). VENDOR.json records the kiln
# commit and a hash of every file. The worktree's launcher/ must be clean, so the commit says exactly what was built.
# Never copy admin-ui sources by hand; never publish the package.
#
#   git -C <kiln checkout> worktree add <dir> <kiln commit>
#   web/scripts/refresh-admin-ui.sh <dir>
#
#   web/scripts/refresh-admin-ui.sh --export <kiln repo or worktree> <commit>
#       builds from `git archive <commit> launcher` in a scratch folder instead: nothing in the kiln checkout is
#       touched (no node_modules, no dist), and any commit can be vendored without a worktree of its own.
#
#   web/scripts/refresh-admin-ui.sh --built <dir> <kiln repo> <commit>
#       vendors a package a runner built (0.3.5: nothing heavy on the PC): <dir> holds its package.json and dist/, as
#       `tools/run exec <a clean kiln worktree at <commit>> --result launcher/packages/admin-ui/dist:<dir>/dist --result
#       launcher/packages/admin-ui/package.json:<dir>/package.json -- bash -c 'cd launcher && bun install --frozen-lockfile
#       && bun run build:admin-ui'` brings them back. No build here; the commit is only read from <kiln repo>, for
#       VENDOR.json, and the job's log must say it built that commit from a clean launcher/.
#
#   web/scripts/refresh-admin-ui.sh --export <kiln repo> <commit> --patch <file> [--patch <file> ...]
#       the same, with Kilnwarden's own changes to the admin pages applied (git apply, in order) to the exported tree
#       before the build. Each patch is a file in this repo (web/scripts/admin-ui-*.patch) whose text says the Kiln
#       commit it is against and why; VENDOR.json records each one with its hash, so the bundle can be rebuilt from the
#       commit and the patches. Only with --export: a kiln worktree is never changed.
#
#   0.2.3: web/scripts/refresh-admin-ui.sh --export <kiln repo> v0.2.0-dev.32.1 --patch web/scripts/admin-ui-heal-default.patch
#   0.2.4: web/scripts/refresh-admin-ui.sh --export <kiln repo> <the 0.2.0-dev.32.3 zone shapes commit> (no patch: the heal
#          default of 0.2.3's patch is in Kiln's own admin pages since 0.2.0-dev.32.2)
#   0.2.5: web/scripts/refresh-admin-ui.sh <a clean detached worktree of Kiln v0.2.0-dev.32.16> (no patch: the map's
#          readability settings live in the browser, so the panel needs nothing new for them)
#   0.2.7: web/scripts/refresh-admin-ui.sh --export <kiln repo> <the 0.2.0-dev.32.17 commit> (no patch: the host seams,
#          creatureBrowse and mapSpotItems, and the uncapped creature forms are Kiln's own. Until 32.17 was built, its
#          dev32/rel3217 branch: first ebcb1b8e with those two lanes as patches, then 0f7b96d9 with them merged; the
#          release is dev32/rel3217r 365bd628, whose launcher/ is 0f7b96d9's)
#   0.2.9: web/scripts/refresh-admin-ui.sh --export <kiln repo> <the 0.2.0-dev.32.21 commit, dev32/rel3221r b375d99e> (no patch: nested config
#          sections show their full path, "Tuning · Admin · Dig Radius"; first vendored from dev32/rel3221 4c993a7e)
#   next release: web/scripts/refresh-admin-ui.sh --export <kiln repo> <main 4265cf98, the merge of kiln#188 on 0.2.0-dev.32.23> (no
#          patch: item_search sends up to 50 item ids its picker matched in the game's names, which Kilnwarden passes through
#          as it does every arg; an older Kiln.Admin ignores them and searches by q alone)
#   0.3.1: web/scripts/refresh-admin-ui.sh --export <kiln repo> v0.2.0-dev.32.31 (no patch: commit 934ad0c2; Spawn page
#          adds Level, Health and Damage fields, matching Kiln.Admin spawn from 0.2.0-dev.32.28)
#   next release: web/scripts/refresh-admin-ui.sh <a clean worktree of Kiln dev32/server-locked-settings f9da3fee> (no patch:
#          the Configs page's "Locked for players", config_locks; built on the hz1 runner, whose Node 18 is too old for
#          vite, with a `node` that runs `bun` first on PATH). Vendor again from the merged 0.2.0-dev.32.37 commit before the
#          release, so VENDOR.json names a commit on Kiln's main.
#   0.3.3: web/scripts/refresh-admin-ui.sh --export <kiln repo> d1db5fd8 (no patch: the build commit of Kiln v0.2.0-dev.33.1,
#          on Kiln's main; launcher/src/admin/limits.ts shows a count with no Kiln-side limit alone, "3 teams", not "3 of
#          2147483647 teams", and the World page's reset card, which only a host with useWorldReset shows, so not
#          Kilnwarden; no new ops or args since f9da3fee. Built on the PC runner, tools/run exec --need local-fs, since the
#          export reads the local kiln repo, with its bun)
#   0.3.4: web/scripts/refresh-admin-ui.sh --export <kiln repo> bc4a2833b (no patch: the release commit of Kiln
#          v0.2.0-dev.33.17 on Kiln's main; first vendored from dev33/b3317-graves 0102984a4. From there to bc4a2833b only
#          the package's English strings changed: Clear graves now says the game's tombstones are not touched (ad6890f18),
#          and launcher-only Doctor, Play and ShroudForge texts that no admin page reads came along; the code is the same.
#          The admin map's Graves layer with its own switch and Clear graves, peter; graves come from state.deaths, which
#          Kiln.Admin sends since before 0.2.0-dev.32.30, so no new ops or args since d1db5fd8. The rest of the range is the
#          launcher's shared UI: the Toaster's "Close all" tray from 3 notices on and smoother toast exits (App.tsx
#          mounts that Toaster, so the panel gets them), menu animations, the opt-in Hearth Dusk look (on only with
#          data-look="new", which Kilnwarden never sets; its styles are not in the package, but its display face "Kiln
#          Fraunces" is still declared, so vite.config.ts drops it as it drops the Alegreya faces), and lazy locale
#          loaders, which the package does not register (English only, as before). Built as 0.3.3 was)
#   0.3.5: web/scripts/refresh-admin-ui.sh --built <dir> <kiln repo> 1a9ed68f3 (no patch: Kiln dev33/map-art-hosting at
#          1a9ed68f351aa0780890a136b2c5084ff8edda7e, reviewed: 33.17's release commit bc4a2833b plus the map finder
#          (dev33/map-finder-wiring, reviewed at 7cc651ee0) and hosted map art. Built on the hz1 runner by tools/run exec
#          in a clean worktree of that commit (job 1219-023742-1754471: bun 1.4.2, `bun install --frozen-lockfile && bun
#          run build:admin-ui`), dist and package.json brought back with --result; the same job at bc4a2833b on hz1 gives
#          0.3.4's vendored admin-ui.js and admin-ui.css byte for byte. From bc4a2833b the package changes only the Map
#          page and AdminHost: mapFinderRoot, mapFinderIconsRoot and mapArtRoot (Kiln's asset API), useMapArtShown, a
#          marker whose icon fails is a dot, never invisible, Retry where the asset API does not answer, and their
#          texts in the 11 languages (the package registers English only). No new KAP op, topic or argument: it needs
#          nothing new from Kiln on the server. Vendor again from Kiln's main once 0.2.0-dev.33.18 is merged there, so
#          VENDOR.json names a commit on main)
#   0.3.6: web/scripts/refresh-admin-ui.sh --built <dir> <kiln repo> 9bf6ebb0d (no patch: Kiln
#          dev33/map-chest-level-filter at 9bf6ebb0dc274fcda6236d992f999f611825a2f5, on main 124132b2f6: dual-thumb
#          sliding Chest level range slider across 5..50 with live readout and inline Reset, on-map active filter pills
#          with one-click Reset/Show for Chest level and Hide found, accurate shown/total category and markers-on
#          counts, Springlands lv 1-3 chests kept at the default 5..50 range, UI state flushed on pagehide/unmount, and a
#          map performance pass (sprite-cached marker drawing, in-place filter and finder updates, no page re-render on
#          pointer moves or view changes). No new KAP op, topic or argument)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
dest="$here/vendor/admin-ui"
built=""
if [ "${1:-}" = "--built" ]; then
  built=${2:?usage: refresh-admin-ui.sh --built <dir> <kiln repo> <commit>}; repo=${3:?usage: refresh-admin-ui.sh --built <dir> <kiln repo> <commit>}
  rev=${4:?usage: refresh-admin-ui.sh --built <dir> <kiln repo> <commit>}
  built=$(cd "$built" && pwd)
  commit=$(git -C "$repo" rev-parse "$rev^{commit}")
  subject=$(git -C "$repo" log -1 --format=%s "$commit")
  patches=()
  [ -f "$built/package.json" ] && [ -f "$built/dist/admin-ui.js" ] && [ -f "$built/dist/admin-ui.css" ] \
    || { echo "$built: not a built @kiln/admin-ui (package.json, dist/admin-ui.js, dist/admin-ui.css)" >&2; exit 1; }
  [ "$(git -C "$repo" show "$commit:launcher/packages/admin-ui/package.json")" = "$(cat "$built/package.json")" ] \
    || { echo "$built/package.json is not the package.json of kiln $commit" >&2; exit 1; }
elif [ "${1:-}" = "--export" ]; then
  repo=${2:?usage: refresh-admin-ui.sh --export <kiln repo> <commit>}; rev=${3:?usage: refresh-admin-ui.sh --export <kiln repo> <commit>}
  commit=$(git -C "$repo" rev-parse "$rev^{commit}")
  subject=$(git -C "$repo" log -1 --format=%s "$commit")
  shift 3
  patches=()
  while [ $# -gt 0 ]; do
    [ "$1" = "--patch" ] && [ -f "${2:-}" ] || { echo "usage: refresh-admin-ui.sh --export <kiln repo> <commit> [--patch <file>]..." >&2; exit 1; }
    patches+=("$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"); shift 2
  done
  scratch=$(mktemp -d "${TMPDIR:-/tmp}/kwa-admin-ui.XXXXXX")
  trap 'rm -rf -- "$scratch"' EXIT
  git -C "$repo" archive "$commit" launcher | tar -x -C "$scratch"
  for pf in "${patches[@]}"; do ( cd "$scratch" && git apply --whitespace=nowarn -p1 "$pf" ) || { echo "$pf does not apply to kiln $commit" >&2; exit 1; }; done
  kiln=$scratch
else
  patches=()
  kiln=${1:?usage: refresh-admin-ui.sh <kiln worktree> | --export <kiln repo> <commit>}
  kiln=$(cd "$kiln" && pwd)
  if [ -n "$(git -C "$kiln" status --porcelain -- launcher ':!launcher/packages/admin-ui/dist' ':!launcher/node_modules')" ]; then
    echo "$kiln/launcher has uncommitted changes: commit or stash them first (the vendored build must match a commit)" >&2
    exit 1
  fi
  commit=$(git -C "$kiln" rev-parse HEAD)
  subject=$(git -C "$kiln" log -1 --format=%s HEAD)
fi
if [ -n "$built" ]; then
  src=$built
else
  [ -f "$kiln/launcher/packages/admin-ui/package.json" ] || { echo "no launcher/packages/admin-ui in $kiln" >&2; exit 1; }
  # KWA_SLOT: an optional wrapper for heavy commands (a low-priority runner on a shared machine)
  slot=${KWA_SLOT:-}
  run() { if [ -n "$slot" ] && [ -x "$slot" ]; then "$slot" "$@"; else "$@"; fi; }
  ( cd "$kiln/launcher" && run bun install --frozen-lockfile && run bun run build:admin-ui )
  src="$kiln/launcher/packages/admin-ui"
fi
rm -rf "$dest.new"
mkdir -p "$dest.new"
cp "$src/package.json" "$dest.new/package.json"
cp -r "$src/dist" "$dest.new/dist"
find "$dest.new/dist" -name '*.map' -delete
# the bundle still names its source map; the map is not vendored
sed -i '/^\/\/# sourceMappingURL=/d' "$dest.new/dist/admin-ui.js"
bun -e '
  const { createHash } = require("node:crypto");
  const { readdirSync, readFileSync, statSync, writeFileSync } = require("node:fs");
  const { join, relative } = require("node:path");
  const [dir, commit, subject, web, ...patches] = process.argv.slice(1);
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const files = Object.fromEntries(walk(dir).sort().map((f) => [relative(dir, f), createHash("sha256").update(readFileSync(f)).digest("hex")]));
  // the patches applied before the build (refresh-admin-ui.sh --patch): each file, as web/ names it, and its hash
  const patched = patches.map((f) => ({ file: relative(web, f), sha256: createHash("sha256").update(readFileSync(f)).digest("hex") }));
  writeFileSync(join(dir, "VENDOR.json"), JSON.stringify({ package: "@kiln/admin-ui", kilnCommit: commit, kilnSubject: subject,
    built: "bun run build:admin-ui (launcher/)", ...(patched.length ? { patches: patched } : {}), files }, null, 2) + "\n");
' "$dest.new" "$commit" "$subject" "$here" "${patches[@]}"
rm -rf "$dest"
mv "$dest.new" "$dest"
echo "vendored @kiln/admin-ui from kiln $commit${patches:+ with ${#patches[@]} patch(es)} into ${dest#$here/}"
