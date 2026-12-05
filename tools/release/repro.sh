#!/usr/bin/env bash
# repro.sh [commit]: build BOTH editions from two clean exports, comparing each edition byte for byte.
# Prerequisites are the same as pack.sh. REPRO_BROKER_PINS supplies the broker's public pins; REPRO_KEEP keeps zips.
set -euo pipefail
here=$(cd "$(dirname "$0")/../.." && pwd)
commit=$(git -C "$here" rev-parse "${1:-HEAD}^{commit}")
epoch=$(git -C "$here" log -1 --format=%ct "$commit")
mkdir -p "$here/dist"
work=$(mktemp -d "$here/dist/repro.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
pins=()
for n in 1 2; do
  d=$work/$n
  mkdir -p "$d"
  git -C "$here" archive "$commit" | tar -x -C "$d"
  ln -s "$(readlink -f "$here/kiln-sdk")" "$d/kiln-sdk"
  mkdir -p "$d/native/kwtls/dist"
  cp "$here"/native/kwtls/dist/kwtls-*.dll* "$d/native/kwtls/dist/"
  if [ -n "${REPRO_BROKER_PINS:-}" ]; then
    cp "$REPRO_BROKER_PINS" "$work/pins-$n.json"
    pins=("-p:WebAdminBrokerPins=$work/pins-$n.json")
  fi
  SOURCE_DATE_EPOCH=$epoch bash "$d/tools/release/pack.sh" "${pins[@]}" > "$work/build-$n.log" 2>&1 || { cat "$work/build-$n.log"; exit 1; }
  for zip in "$d"/dist/*.zip; do
    echo "build $n: $(basename "$zip") $(sha256sum "$zip" | cut -d' ' -f1)"
    if [ -n "${REPRO_KEEP:-}" ]; then cp "$zip" "$REPRO_KEEP/build-$n-$(basename "$zip")"; fi
  done
done
python3 -I - "$work/1/dist" "$work/2/dist" <<'PY'
import hashlib, pathlib, sys, zipfile
left, right = map(pathlib.Path, sys.argv[1:])
assert sorted(p.name for p in left.glob('*.zip')) == sorted(p.name for p in right.glob('*.zip'))
bad = False
for a in sorted(left.glob('*.zip')):
    b = right / a.name
    if a.read_bytes() == b.read_bytes():
        print('reproducible: ' + a.name)
        continue
    bad = True
    print('NOT reproducible: ' + a.name)
    with zipfile.ZipFile(a) as za, zipfile.ZipFile(b) as zb:
        hashes = lambda z: {i.filename: hashlib.sha256(z.read(i)).hexdigest() for i in z.infolist()}
        ha, hb = hashes(za), hashes(zb)
        for name in sorted(ha.keys() | hb.keys()):
            if ha.get(name) != hb.get(name): print('  ' + name)
sys.exit(1 if bad else 0)
PY
