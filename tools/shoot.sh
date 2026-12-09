#!/bin/sh
# Rebuilds out/ and takes the four screenshots the entry hands in, with headless Chrome at 1440x1080:
# the board, a detail view, a filtered and re-sorted view, and the compare view. Run from the repository root:
#   tools/shoot.sh <path to the kit's input/snapshot.json>
set -eu
snapshot=${1:?usage: tools/shoot.sh <snapshot.json>}
chrome=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
profile=$(mktemp -d)
rm -rf out && mkdir -p out
# The first run may stop at the screenshot check; it has written data.js and dashboard/ by then.
MAKEFUN_OUTPUT_DIR=out node main.ts --input "$snapshot" >/dev/null 2>&1 || true
page="file://$(pwd)/out/dashboard/index.html"
shoot() {
  "$chrome" --headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check \
    --user-data-dir="$profile" --window-size="1440,${3:-1080}" --virtual-time-budget=6000 \
    --screenshot="screenshots/$1" "$page$2" >/dev/null 2>&1
}
shoot 1-board.png '' 1410   # ends on a row boundary
shoot 2-detail.png '#p=onre' 1440
shoot 3-filtered.png '#chain=Solana&sort=per1k&dir=desc' 1380
shoot 4-compare.png '#tab=compare&cmp=onre,veda,polymarket-international,usdd' 1340
rm -rf "$profile"
python3 tools/squeeze.py screenshots/*.png
MAKEFUN_OUTPUT_DIR=out node main.ts --input "$snapshot"
ls -l screenshots out/dossier.json
