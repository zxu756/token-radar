#!/bin/sh
# Rebuilds out/ and takes the three screenshots the entry hands in, with headless Chrome at 1440x1080:
# the board, one protocol's detail view and a filtered, re-sorted view. Run from the repository root:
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
    --user-data-dir="$profile" --window-size=1440,1080 --virtual-time-budget=6000 \
    --screenshot="screenshots/$1" "$page$2" >/dev/null 2>&1
}
shoot 1-board.png ''
shoot 2-detail.png '#p=onre'
shoot 3-filtered.png '#chain=Solana&sort=per1k&dir=desc'
rm -rf "$profile"
python3 tools/squeeze.py screenshots/1-board.png screenshots/2-detail.png screenshots/3-filtered.png
MAKEFUN_OUTPUT_DIR=out node main.ts --input "$snapshot"
ls -l screenshots out/dossier.json
